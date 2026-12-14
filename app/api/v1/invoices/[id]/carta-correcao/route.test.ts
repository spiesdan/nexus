/**
 * POST /api/v1/invoices/[id]/carta-correcao — reler antes de transmitir (#1225).
 *
 * A carta é append-only (#1205): a sequência da CC-e não volta atrás. Se a
 * trava recusasse DEPOIS do insert, a nota ficaria com um número queimado e
 * uma carta na timeline que nunca foi ao fisco. Por isso o teste fixa a ORDEM:
 * consulta → recusa, nada é inserido; consulta → libera, insere e transmite.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import {
  carregarContextoSped,
  motivoDeNaoTransmitir,
} from "@/lib/fiscal/eventos";
import { relerNotaAntesDeAgir } from "@/lib/fiscal/trava-de-consulta";
import { transmitirCartaRegistrada } from "@/lib/fiscal/transmissao";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/fiscal/eventos", () => ({
  carregarContextoSped: vi.fn(),
  motivoDeNaoTransmitir: vi.fn(() => null),
  montarMensagemCarta: vi.fn((seq: number, texto: string) => `[${seq}/20] ${texto}`),
}));
vi.mock("@/lib/fiscal/trava-de-consulta", () => ({
  relerNotaAntesDeAgir: vi.fn(),
  temChaveParaConsultar: vi.fn(() => true),
}));
vi.mock("@/lib/fiscal/transmissao", () => ({
  transmitirCartaRegistrada: vi.fn(),
}));

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const NOTA_ID = "11111111-1111-4111-8111-111111111111";
const CHAVE = "42261135233142000183550010000046411361083248";
const CORRECAO = "Correção do endereço de entrega, rua e número.";

type Chamada = { tabela: string; op: string; args: unknown[] };
let chamadas: Chamada[] = [];

function builder(tabela: string, respostas: Record<string, unknown>) {
  let op = "select";
  const q: Record<string, unknown> = {};
  q.select = () => q;
  for (const nome of ["eq", "in", "order", "limit", "is", "not"]) q[nome] = () => q;
  q.insert = (valor: unknown) => {
    op = "insert";
    chamadas.push({ tabela, op, args: [valor] });
    return q;
  };
  const responder = () => respostas[`${tabela}:${op}`] ?? { data: null, error: null };
  q.single = () => Promise.resolve(responder());
  q.maybeSingle = () => Promise.resolve(responder());
  q.then = (ok: unknown, err: unknown) =>
    Promise.resolve(responder()).then(ok as never, err as never);
  return q;
}

function montar(over: { chave?: string | null } = {}) {
  chamadas = [];
  const cliente = {
    from: (tabela: string) =>
      builder(tabela, {
        "invoices:select": {
          data: {
            id: NOTA_ID,
            status: "autorizada",
            numero: 42,
            serie: "1",
            chave_acesso: over.chave === undefined ? CHAVE : over.chave,
          },
          error: null,
        },
      }),
  };
  const admin = {
    from: (tabela: string) =>
      builder(tabela, {
        // Contagem da sequência (head + count) devolve 0 cartas antes desta.
        "fiscal_events:select": { data: null, count: 0, error: null },
        "fiscal_events:insert": {
          data: {
            id: "evento-1",
            tipo: "carta_correcao",
            status: "registrada_local",
            mensagem: `[1/20] ${CORRECAO}`,
            protocolo: null,
            created_at: "2026-12-12T12:00:00.000Z",
          },
          error: null,
        },
      }),
  };
  vi.mocked(createClient).mockResolvedValue(cliente as never);
  vi.mocked(createAdminClient).mockReturnValue(admin as never);
}

async function enviar(correcao = CORRECAO) {
  const { POST } = await import("./route");
  const req = new NextRequest(`http://localhost/api/v1/invoices/${NOTA_ID}/carta-correcao`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ correcao }),
  });
  return POST(req, { params: Promise.resolve({ id: NOTA_ID }) });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    org: { orgId: ORG_ID },
    user: { id: "user-1" },
  } as never);
  vi.mocked(carregarContextoSped).mockResolvedValue({ orgId: ORG_ID } as never);
  vi.mocked(motivoDeNaoTransmitir).mockReturnValue(null);
  vi.mocked(relerNotaAntesDeAgir).mockResolvedValue({ decisao: "seguir" } as never);
  vi.mocked(transmitirCartaRegistrada).mockResolvedValue({
    evento: { id: "evento-resultado" },
  } as never);
});

describe("carta de correção — reler antes de transmitir", () => {
  it("situação divergente recusa ANTES do insert: nenhuma carta queimada", async () => {
    vi.mocked(relerNotaAntesDeAgir).mockResolvedValueOnce({
      decisao: "recusar",
      codigo: "fiscal_situacao_divergente",
      status: 409,
      mensagem: "A nota consta CANCELADA no provedor (cStat 101: Cancelamento homologado): não há o que corrigir. Nada foi transmitido.",
    } as never);
    montar();

    const res = await enviar();
    expect(res.status).toBe(409);
    const corpo = (await res.json()) as { error: { code: string } };
    expect(corpo.error.code).toBe("fiscal_situacao_divergente");

    expect(
      chamadas.some((c) => c.tabela === "fiscal_events" && c.op === "insert"),
      "a carta não pode ser registrada quando a consulta recusa",
    ).toBe(false);
    expect(transmitirCartaRegistrada).not.toHaveBeenCalled();
  });

  it("a consulta acontece antes de registrar a carta e de transmitir", async () => {
    montar();

    const res = await enviar();
    expect(res.status).toBe(201);

    expect(relerNotaAntesDeAgir).toHaveBeenCalledWith(
      expect.anything(),
      CHAVE,
      "carta_correcao",
    );
    const ordemDaConsulta = vi.mocked(relerNotaAntesDeAgir).mock.invocationCallOrder[0] ?? 0;
    const ordemDaTransmissao = vi.mocked(transmitirCartaRegistrada).mock.invocationCallOrder[0] ?? 0;
    expect(ordemDaConsulta).toBeGreaterThan(0);
    expect(ordemDaConsulta).toBeLessThan(ordemDaTransmissao);
    expect(chamadas.some((c) => c.tabela === "fiscal_events" && c.op === "insert")).toBe(true);
    expect(audit).toHaveBeenCalled();
  });

  it("sem configuração fiscal a consulta nem roda: a carta continua local", async () => {
    vi.mocked(motivoDeNaoTransmitir).mockReturnValue("Sem emissor fiscal com certificado.");
    montar();

    const res = await enviar();
    expect(res.status).toBe(201);
    expect(relerNotaAntesDeAgir).not.toHaveBeenCalled();
    expect(chamadas.some((c) => c.tabela === "fiscal_events" && c.op === "insert")).toBe(true);
  });
});
