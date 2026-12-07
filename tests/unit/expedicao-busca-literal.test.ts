/**
 * A busca da fila de expedição é LITERAL — vírgula, parêntese, asterisco,
 * `%`, barra invertida e aspas não podem virar sintaxe do `or=` do PostgREST.
 *
 * Regressão real: "chave de fenda 3,5mm" e "cabo, 3m" quebravam a consulta
 * (a vírgula separa condições e o parêntese agrupa) e a tela respondia erro em
 * vez de filtrar. Aqui as duas rotas que a tela chama hoje respondem 200 e
 * devolvem resultado coerente; a busca normal e a paginação seguem estáveis.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG = "22222222-2222-4222-8222-222222222222";
const CARGA = "11111111-1111-4111-8111-111111111111";

type Linha = Record<string, unknown>;

type CorpoPedidos = {
  data: { pedidos: Linha[]; total: number; pagina: number; limite: number };
};

/** Interpreta uma condição do `or=` como o PostgREST faria, sem DSL. */
function parteCasa(parte: string, linha: Linha): boolean {
  const inId = parte.match(/^(id|contact_id)\.in\.\((.*)\)$/);
  if (inId) {
    const campo = inId[1] === "contact_id" ? "contact_id" : "id";
    return (inId[2] ?? "").split(",").filter(Boolean).includes(String(linha[campo]));
  }
  const m = parte.match(/^([a-z_.]+)\.(ilike|eq)\.(.*)$/i);
  if (!m) throw new Error(`condição inesperada no or=: ${parte}`);
  const campo = m[1] ?? "";
  const op = m[2] ?? "";
  const valor = m[3] ?? "";
  if (op === "eq") return String(linha[campo]) === valor;
  return String(linha[campo] ?? "")
    .toLowerCase()
    .includes(valor.replace(/%/g, "").toLowerCase());
}

function clienteFalso(tabelas: Record<string, Linha[]>) {
  const ors: string[] = [];
  return {
    ors,
    from(tabela: string) {
      const base = tabelas[tabela] ?? [];
      const filtros: Array<(r: Linha) => boolean> = [];
      let faixa: [number, number] | null = null;
      const q: Record<string, unknown> = {};
      q.select = () => q;
      q.eq = (campo: string, valor: unknown) => {
        filtros.push((r) => r[campo] === valor);
        return q;
      };
      q.in = (campo: string, valores: unknown[]) => {
        filtros.push((r) => valores.includes(r[campo]));
        return q;
      };
      q.ilike = (campo: string, padrao: string) => {
        const alvo = padrao.replace(/%/g, "").toLowerCase();
        filtros.push((r) =>
          String(r[campo] ?? "")
            .toLowerCase()
            .includes(alvo),
        );
        return q;
      };
      q.not = (campo: string, _op: string, valor: string) => {
        const ids = valor.replace(/[()]/g, "").split(",").filter(Boolean);
        filtros.push((r) => !ids.includes(String(r[campo])));
        return q;
      };
      q.or = (expr: string) => {
        ors.push(expr);
        // O teste também prova que o valor não tem vírgula: sem isso este
        // split do fake reproduziria exatamente a quebra da consulta real.
        const partes = expr.split(",");
        filtros.push((r) => partes.some((p) => parteCasa(p, r)));
        return q;
      };
      q.order = () => q;
      // A pré-consulta de contatos usa .order().limit(500).
      q.limit = () => q;
      q.range = (de: number, ate: number) => {
        faixa = [de, ate];
        return q;
      };
      q.maybeSingle = () => {
        const linhas = base.filter((r) => filtros.every((f) => f(r)));
        return Promise.resolve({ data: linhas[0] ?? null, error: null });
      };
      q.then = (ok: (v: unknown) => void, falha: (e: unknown) => void) => {
        const linhas = base.filter((r) => filtros.every((f) => f(r)));
        const data = faixa ? linhas.slice(faixa[0], faixa[1] + 1) : linhas;
        return Promise.resolve({ data, count: linhas.length, error: null }).then(ok, falha);
      };
      return q;
    },
  };
}

const CARGAS: Linha[] = [
  {
    id: CARGA,
    organization_id: ORG,
    numero: 250,
    status: "montando",
    placa: "ABC1D23",
    motorista_nome: "João",
    created_at: "2026-11-28T10:00:00Z",
  },
  {
    id: "22222222-0000-4000-8000-000000000002",
    organization_id: ORG,
    numero: 251,
    status: "montando",
    placa: "XYZ9A11",
    motorista_nome: "Maria",
    created_at: "2026-11-28T09:00:00Z",
  },
];

const PEDIDOS: Linha[] = [
  {
    id: "p1",
    organization_id: ORG,
    numero: 1,
    cliente_nome: "Cabo Flexível 3m",
    cidade: "Joinville",
    status: "aprovado",
    created_at: "2026-11-28T10:00:00Z",
  },
  {
    id: "p2",
    organization_id: ORG,
    numero: 2,
    cliente_nome: "Cabo 5m",
    cidade: "Joinville",
    status: "aprovado",
    created_at: "2026-11-28T09:00:00Z",
  },
  {
    id: "p3",
    organization_id: ORG,
    numero: 3,
    cliente_nome: "Chave Philips",
    cidade: "Blumenau",
    status: "aprovado",
    created_at: "2026-11-28T08:00:00Z",
  },
  {
    id: "p4",
    organization_id: ORG,
    numero: 4,
    cliente_nome: "Detergente 500ml",
    cidade: "Itajaí",
    status: "aprovado",
    created_at: "2026-11-28T07:00:00Z",
  },
];

let fake: ReturnType<typeof clienteFalso>;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "u1" },
    org: { orgId: ORG, role: "agent" },
  } as never);
  fake = clienteFalso({
    shipments: CARGAS,
    shipment_orders: [],
    commercial_orders: PEDIDOS,
    contacts: [],
  });
  vi.mocked(createClient).mockResolvedValue(fake as never);
});

async function getCargas(query: string) {
  const { GET } = await import("@/app/api/v1/shipments/route");
  const res = await GET(new NextRequest(`http://x/api/v1/shipments?${query}`));
  return { res, corpo: (await res.json()) as { data: Linha[]; meta: { total: number } } };
}

async function getPedidos(query: string) {
  const { GET } = await import("@/app/api/v1/shipments/[id]/orders/route");
  const res = await GET(new NextRequest(`http://x/api/v1/shipments/${CARGA}/orders?${query}`), {
    params: Promise.resolve({ id: CARGA }),
  });
  return { res, corpo: (await res.json()) as CorpoPedidos };
}

/**
 * O filtro pode ter `%` como DELIMITADOR do ilike e `(...)` no `id.in.(...)`.
 * O que não pode aparecer é DSL dentro do VALOR de cada condição.
 */
function semSintaxe(expr: string): boolean {
  return expr.split(",").every((parte) => {
    if (/^id\.in\.\([^)]*\)$/.test(parte)) return true;
    const valor = parte.match(/^[a-z_.]+\.(?:ilike\.%|eq\.)(.*?)(?:%|)$/i)?.[1] ?? parte;
    return !/[%*,()"\\]/.test(valor);
  });
}

describe("GET /api/v1/shipments — busca literal", () => {
  it("vírgula não quebra a consulta e acha a carga", async () => {
    const { res, corpo } = await getCargas("busca=ABC1%2C%20D23");
    expect(res.status).toBe(200);
    expect(corpo.data.map((c) => c.numero)).toEqual([250]);
    expect(fake.ors.every(semSintaxe)).toBe(true);
  });

  it("parêntese, asterisco e aspas não viram sintaxe", async () => {
    for (const termo of ["(Jo%C3%A3o)", "Jo%C3%A3o*", "%22Jo%C3%A3o%22"]) {
      const { res, corpo } = await getCargas(`busca=${termo}`);
      expect(res.status).toBe(200);
      expect(corpo.data.map((c) => c.numero)).toEqual([250]);
    }
  });

  it("termo vazio ou só separadores devolve a lista inteira", async () => {
    const { res, corpo } = await getCargas("busca=%20%2C%2C()*%25%5C%20");
    expect(res.status).toBe(200);
    expect(corpo.meta.total).toBe(2);
  });

  it("busca normal por placa continua achando", async () => {
    const { corpo } = await getCargas("busca=XYZ9");
    expect(corpo.data.map((c) => c.numero)).toEqual([251]);
  });
});

describe("GET /shipments/[id]/orders — busca literal", () => {
  it("'cabo, 3m' acha o pedido com as duas palavras, sem erro", async () => {
    const { res, corpo } = await getPedidos("busca=cabo%2C%203m");
    expect(res.status).toBe(200);
    expect(corpo.data.pedidos.map((p) => p.numero)).toEqual([1]);
    expect(fake.ors.every(semSintaxe)).toBe(true);
  });

  it("parêntese: 'chave (philips)'", async () => {
    const { res, corpo } = await getPedidos("busca=chave%20(philips)");
    expect(res.status).toBe(200);
    expect(corpo.data.pedidos.map((p) => p.numero)).toEqual([3]);
  });

  it("asterisco: 'chave*' não é curinga", async () => {
    const { res, corpo } = await getPedidos("busca=chave*");
    expect(res.status).toBe(200);
    expect(corpo.data.pedidos.map((p) => p.numero)).toEqual([3]);
  });

  it("só separadores devolve todos os pedidos", async () => {
    const { res, corpo } = await getPedidos("busca=%20%2C%2C()*%25%5C%20");
    expect(res.status).toBe(200);
    expect(corpo.data.total).toBe(4);
  });

  it("busca normal 'detergente 500' continua achando", async () => {
    const { corpo } = await getPedidos("busca=detergente%20500");
    expect(corpo.data.pedidos.map((p) => p.numero)).toEqual([4]);
  });

  it("paginação continua estável com busca", async () => {
    const p1 = await getPedidos("busca=cabo&pagina=1&limite=1");
    const p2 = await getPedidos("busca=cabo&pagina=2&limite=1");
    expect(p1.corpo.data.total).toBe(2);
    expect(p2.corpo.data.total).toBe(2);
    expect(p1.corpo.data.pedidos).toHaveLength(1);
    expect(p2.corpo.data.pedidos).toHaveLength(1);
    expect(p1.corpo.data.pedidos[0]?.id).not.toBe(p2.corpo.data.pedidos[0]?.id);
  });
});
