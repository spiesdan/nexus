/**
 * `GET /api/v1/products?busca=` — O SELETOR DO PEDIDO ACHA POR PALAVRA-CHAVE.
 *
 * O dono digitou "saco de lixo 100" no "Criar pedido" e não achou os sacos
 * de 100L: a rota exigia a FRASE INTEIRA como substring (`ilike %saco de lixo
 * 100%`) e ainda cortava em 12 por ativo/nome. O catálogo real tem 1.196
 * produtos e 73 com SACO; os 100L existem e estão ativos.
 *
 * A rota passa a usar a MESMA busca por token do agente (`lib/catalogo/busca`)
 * e ordena: código exato/EAN primeiro, depois nome, depois marca/categoria. O
 * limite é aplicado DEPOIS do ranking.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { ROLE_RANK, type AuthUser, type Role } from "@/lib/auth/types";
import { createClient } from "@/lib/supabase/server";
import { tokenizar } from "@/lib/catalogo/busca";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

const ORG = "11111111-1111-4111-8111-111111111111";
const OUTRA_ORG = "22222222-2222-4222-8222-222222222222";

interface Linha {
  id: string;
  organization_id: string;
  codigo: string;
  nome: string;
  marca: string | null;
  categoria: string | null;
  ativo: boolean;
  preco_cents: number;
}

const catalogo: Linha[] = [
  // Os cinco 100L medidos em produção.
  { codigo: "613", nome: "SACO DE LIXO 100L C/100 AMARELO", marca: "BIL", categoria: "SACOS" },
  { codigo: "338", nome: "SACO DE LIXO 100L C/100 AZUL", marca: "BIL", categoria: "SACOS" },
  { codigo: "761", nome: "SACO DE LIXO 100L C/100 CINZA", marca: "BIL", categoria: "SACOS" },
  { codigo: "336", nome: "SACO DE LIXO 100L C/100 MARROM", marca: "BIL", categoria: "SACOS" },
  { codigo: "335", nome: "Saco de lixo 100L 100un colorido", marca: "BIL", categoria: "SACOS" },
  // Ruído: 60 sacos de outros volumes que vêm antes no array (e encheriam o
  // limite=12 se o corte fosse no banco, como era antes) mas não têm o número
  // 100 nem ordenam antes dos 100L por nome.
  ...Array.from({ length: 60 }, (_, i) => ({
    codigo: `A${i}`,
    nome: `SACO DE LIXO 50L C/50 REF ${String(i).padStart(2, "0")}`,
    marca: null,
    categoria: "SACOS",
  })),
  // Produto que casa por marca, não pelo nome.
  { codigo: "900", nome: "ESPONJA DUPLA FACE", marca: "SACO LIXO 100", categoria: "LIMPEZA" },
  // Produto de outra organização com o mesmo nome: nunca pode aparecer.
  {
    codigo: "777",
    nome: "SACO DE LIXO 100L C/100 AMARELO",
    marca: "BIL",
    categoria: "SACOS",
    organization_id: OUTRA_ORG,
  },
  // EAN de 13 dígitos guardado em `codigo` (não existe coluna ean).
  { codigo: "7891234567895", nome: "Zzz produto bipado", marca: "Marca X", categoria: "GERAL" },
].map((p, i) => ({
  id: `p-${p.codigo}`,
  organization_id: ORG,
  ativo: true,
  preco_cents: 1000 + i,
  ...p,
  marca: p.marca ?? null,
  categoria: p.categoria ?? null,
}));

function banco() {
  const capturados: number[] = [];
  vi.mocked(createClient).mockResolvedValue({
    from: () => {
      const filtros: Record<string, unknown> = {};
      const q: Record<string, unknown> = {};
      q.select = () => q;
      q.eq = (col: string, valor: unknown) => {
        filtros[col] = valor;
        return q;
      };
      q.or = () => q;
      q.order = () => q;
      q.limit = (n: number) => {
        capturados.push(n);
        const filtradas = catalogo.filter((l) =>
          Object.entries(filtros).every(
            ([col, v]) => (l as unknown as Record<string, unknown>)[col] === v,
          ),
        );
        // O PostgREST corta em `limit`; a rota de busca pede 2000 e fatia depois.
        return Promise.resolve({ data: filtradas.slice(0, n), error: null });
      };
      q.maybeSingle = () => {
        const achado = catalogo.find((l) =>
          Object.entries(filtros).every(
            ([col, v]) => (l as unknown as Record<string, unknown>)[col] === v,
          ),
        );
        return Promise.resolve({ data: achado ?? null, error: null });
      };
      return q;
    },
  } as never);
  return { capturados };
}

function sessao() {
  const user = { id: "user-1" } as AuthUser;
  vi.mocked(requireRole).mockImplementation(async (min: Role) =>
    ROLE_RANK["viewer" as Role] >= ROLE_RANK[min]
      ? { ok: true, user, org: { orgId: ORG, name: "Org", role: "viewer" as Role } }
      : { ok: false, response: fail("forbidden_role", "x", 403, {}) },
  );
}

function get(querystring: string) {
  return new NextRequest(`http://x/api/v1/products${querystring}`);
}

async function buscar(termo: string, limite = 12): Promise<Linha[]> {
  const { GET } = await import("@/app/api/v1/products/route");
  const res = await GET(get(`?busca=${encodeURIComponent(termo)}&limite=${limite}`));
  expect(res.status).toBe(200);
  return ((await res.json()) as { data: Linha[] }).data;
}

const CODIGOS_100L = ["613", "338", "761", "336", "335"];

beforeEach(() => {
  vi.clearAllMocks();
  sessao();
});

describe("GET /api/v1/products — palavra-chave do seletor de pedido", () => {
  it("'saco lixo 100' devolve os cinco 100L, sem cortar em 12 antes de ranquear", async () => {
    banco();
    const r = await buscar("saco lixo 100");
    const codigos = r.map((p) => p.codigo);
    for (const c of CODIGOS_100L) expect(codigos, `faltou ${c}`).toContain(c);
  });

  it("'saco' também traz os 100L entre os resultados visíveis", async () => {
    banco();
    const r = await buscar("saco");
    expect(r.map((p) => p.codigo)).toEqual(expect.arrayContaining(CODIGOS_100L));
  });

  it("'lixo 100' e 'saco de lixo' (sem acento/caixa) acham os mesmos 100L", async () => {
    banco();
    for (const termo of ["lixo 100", "saco de lixo", "SACO DE LIXO 100"]) {
      const codigos = (await buscar(termo)).map((p) => p.codigo);
      for (const c of CODIGOS_100L) expect(codigos, `${termo} não achou ${c}`).toContain(c);
    }
  });

  it("'100l', '100 litros', '100un' e '100 un' casam os mesmos itens", async () => {
    banco();
    const base = (await buscar("100l")).map((p) => p.codigo);
    for (const termo of ["100 litros", "100un", "100 un"]) {
      const codigos = (await buscar(termo)).map((p) => p.codigo);
      expect(codigos, `${termo} diferiu de 100l`).toEqual(base);
    }
    for (const c of CODIGOS_100L) expect(base).toContain(c);
    expect(tokenizar("100 litros").palavras).toEqual([]);
    expect(tokenizar("100 un").numeros).toEqual(["100"]);
  });

  it("código exato 613 vem em primeiro, mesmo com limite=1", async () => {
    banco();
    const r = await buscar("613", 1);
    expect(r).toHaveLength(1);
    expect(r[0]?.codigo).toBe("613");
  });

  it("EAN de 13 dígitos preenchido em codigo vem em primeiro", async () => {
    banco();
    const r = await buscar("7891234567895", 1);
    expect(r).toHaveLength(1);
    expect(r[0]?.codigo).toBe("7891234567895");
  });

  it("nome vence marca: quem casa pelo nome vem antes de quem só casa pela marca", async () => {
    banco();
    const r = await buscar("saco lixo 100", 50);
    const posMarca = r.findIndex((p) => p.codigo === "900");
    const posNome = r.findIndex((p) => p.codigo === "613");
    expect(posNome).toBeGreaterThanOrEqual(0);
    expect(posMarca).toBeGreaterThan(posNome);
  });

  it("nada de outra organização entra, nem pelo nome nem pelo código exato", async () => {
    banco();
    const r = await buscar("saco de lixo", 50);
    expect(r.every((p) => p.organization_id === ORG)).toBe(true);
    expect(r.some((p) => p.id === "p-777")).toBe(false);
  });

  it("o limite pedido é aplicado DEPOIS do ranking", async () => {
    const { capturados } = banco();
    const r = await buscar("saco lixo 100", 2);
    expect(r).toHaveLength(2);
    // O pool da busca não é cortado pelo limite do seletor.
    expect(capturados).toContain(2000);
  });

  it("código exato e EAN FORA do pool de 2.000 ainda aparecem no topo", async () => {
    // O pool de candidatos é limitado a 2.000 linhas; o produto bipado pode
    // ficar fora dele (catálogo maior ou ordenação que o empurra para o fim).
    // A leitura por chave (`codigo` exato) é o que garante que ele não suma.
    // Mutação que remove a faixa de código exato do ranking deve reprovar aqui.
    const alvos = ["613", "7891234567895"];
    const grande: Linha[] = [
      ...Array.from({ length: 2005 }, (_, i) => ({
        id: `n-${i}`,
        organization_id: ORG,
        codigo: `ZZ-${String(i).padStart(4, "0")}`,
        nome: `Zzz produto comum ${i}`,
        marca: "Marca",
        categoria: "GERAL",
        ativo: true,
        preco_cents: 1000 + i,
      })),
      ...alvos.map((codigo) => ({
        id: `exato-${codigo}`,
        organization_id: ORG,
        codigo,
        nome: "Zzz produto bipado fora do pool",
        marca: "Marca",
        categoria: "GERAL",
        ativo: false,
        preco_cents: 9999,
      })),
    ];
    vi.mocked(createClient).mockResolvedValue({
      from: () => {
        const filtros: Record<string, unknown> = {};
        const q: Record<string, unknown> = {};
        q.select = () => q;
        q.eq = (col: string, valor: unknown) => {
          filtros[col] = valor;
          return q;
        };
        q.or = () => q;
        q.order = () => q;
        q.limit = (n: number) =>
          Promise.resolve({
            data: grande
              .filter((l) =>
                Object.entries(filtros).every(
                  ([col, v]) => (l as unknown as Record<string, unknown>)[col] === v,
                ),
              )
              .slice(0, n),
            error: null,
          });
        q.maybeSingle = () => {
          const achado = grande.find((l) =>
            Object.entries(filtros).every(
              ([col, v]) => (l as unknown as Record<string, unknown>)[col] === v,
            ),
          );
          return Promise.resolve({ data: achado ?? null, error: null });
        };
        return q;
      },
    } as never);

    for (const codigo of alvos) {
      const r = await buscar(codigo, 5);
      expect(r[0]?.codigo, `${codigo} fora do pool não veio no topo`).toBe(codigo);
      expect(r.filter((p) => p.codigo === codigo)).toHaveLength(1);
    }
  });
});
