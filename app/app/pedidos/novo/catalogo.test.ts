/**
 * O CATÁLOGO DO PEDIDO EM BLOCOS — o PostgREST corta cada leitura em 1.000
 * linhas mesmo quando a consulta pede `.limit(2000)`.
 *
 * A instalação real tem 1.132 produtos ativos; "VERDINHA" ocupa as posições
 * 1.128–1.130 na ordem por nome. Com uma leitura única, os três ficavam fora
 * do lote sem erro e sem aviso. Aqui o banco dublê IMPÕE o corte de 1.000 por
 * requisição (a mesma regra do PostgREST) — só a leitura paginada por `range`
 * devolve os 1.132.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { carregarCatalogoDoPedido, TETO_DO_CATALOGO_DO_PEDIDO } from "./catalogo";

const ORG = "11111111-1111-4111-8111-111111111111";
const OUTRA_ORG = "22222222-2222-4222-8222-222222222222";

interface Linha {
  id: string;
  organization_id: string;
  ativo: boolean;
  nome: string;
  codigo: string;
}

function linha(i: number, nome: string, codigo: string, over: Partial<Linha> = {}): Linha {
  return {
    id: `id-${String(i).padStart(5, "0")}`,
    organization_id: ORG,
    ativo: true,
    nome,
    codigo,
    ...over,
  };
}

/** 1.127 "AAA …" + os 3 VERDINHA + 2 "ZZZ …" = 1.132 ativos. */
function catalogoReal(): Linha[] {
  const ruido = Array.from({ length: 1127 }, (_, i) =>
    linha(i, `AAA PRODUTO ${String(i).padStart(5, "0")}`, `A${i}`),
  );
  const verdinhas = [
    linha(2001, "VERDINHA 2,6KG", "720"),
    linha(2002, "VERDINHA 750G", "721"),
    linha(2003, "VERDINHA 750G", "463"),
  ];
  const fim = Array.from({ length: 2 }, (_, i) => linha(3000 + i, `ZZZ ${i}`, `Z${i}`));
  return [...ruido, ...verdinhas, ...fim];
}

function banco(linhas: Linha[]) {
  const chamadas: {
    tabela: string;
    de: number;
    ate: number;
    filtros: Record<string, unknown>;
    ordens: string[];
  }[] = [];
  const client = {
    from(tabela: string) {
      const filtros: Record<string, unknown> = {};
      const ordens: string[] = [];
      const q: Record<string, unknown> = {
        select: () => q,
        eq: (col: string, valor: unknown) => {
          filtros[col] = valor;
          return q;
        },
        order: (col: string) => {
          ordens.push(col);
          return q;
        },
        range: (de: number, ate: number) => {
          chamadas.push({ tabela, de, ate, filtros: { ...filtros }, ordens: [...ordens] });
          const filtradas = linhas
            .filter((l) =>
              Object.entries(filtros).every(
                ([col, valor]) => (l as unknown as Record<string, unknown>)[col] === valor,
              ),
            )
            // Ordem estável como o Postgres: nome e depois id (desempate).
            .sort((a, b) => a.nome.localeCompare(b.nome) || a.id.localeCompare(b.id));
          // O PostgREST devolve NO MÁXIMO 1.000 linhas por requisição, mesmo
          // que o `range` peça mais. É a regra que causou o corte silencioso.
          const tamanho = Math.min(ate - de + 1, 1000);
          return Promise.resolve({
            data: filtradas.slice(de, de + tamanho),
            error: null,
          });
        },
      };
      return q;
    },
  } as unknown as SupabaseClient;
  return { client, chamadas };
}

describe("carregarCatalogoDoPedido — leitura em blocos", () => {
  it("traz os 1.132 ativos, incluindo os 3 VERDINHA além da linha 1.000", async () => {
    const { client, chamadas } = banco(catalogoReal());
    const r = await carregarCatalogoDoPedido(client, ORG);

    expect(r.erro).toBeNull();
    expect(r.truncado).toBe(false);
    expect(r.produtos).toHaveLength(1132);
    const verdinhas = r.produtos.filter((p) => p.nome.includes("VERDINHA"));
    expect(verdinhas.map((p) => p.codigo)).toEqual(["720", "721", "463"]);
    // A leitura foi paginada: dois blocos, 0–999 e 1.000–1.999.
    expect(chamadas.map((c) => [c.de, c.ate])).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
    // Toda consulta é filtrada pela organização e por ativo; ordem estável.
    for (const c of chamadas) {
      expect(c.tabela).toBe("catalog_products");
      expect(c.filtros).toMatchObject({ organization_id: ORG, ativo: true });
      expect(c.ordens).toEqual(["nome", "id"]);
    }
  });

  it("respeita o teto de 2.000 e sinaliza o corte quando há mais produtos", async () => {
    const linhas = Array.from({ length: 2500 }, (_, i) =>
      linha(i, `AAA ${String(i).padStart(5, "0")}`, `A${i}`),
    );
    const { client, chamadas } = banco(linhas);
    const r = await carregarCatalogoDoPedido(client, ORG);

    expect(r.produtos).toHaveLength(TETO_DO_CATALOGO_DO_PEDIDO);
    expect(r.truncado).toBe(true);
    expect(r.erro).toMatch(/acima de 2000/);
    expect(chamadas).toHaveLength(3);
  });

  it("não devolve produto de outra organização nem inativo", async () => {
    const { client } = banco([
      linha(1, "AAA ativo", "1"),
      linha(2, "AAA inativo", "2", { ativo: false }),
      linha(3, "AAA outra org", "3", { organization_id: OUTRA_ORG }),
    ]);
    const r = await carregarCatalogoDoPedido(client, ORG);
    expect(r.produtos.map((p) => p.codigo)).toEqual(["1"]);
  });

  it("erro de leitura não vira catálogo vazio silencioso", async () => {
    const client = {
      from: () => {
        const q: Record<string, unknown> = {
          select: () => q,
          eq: () => q,
          order: () => q,
          range: () => Promise.resolve({ data: null, error: { message: "banco fora" } }),
        };
        return q;
      },
    } as unknown as SupabaseClient;
    const r = await carregarCatalogoDoPedido(client, ORG);
    expect(r.erro).toBe("banco fora");
    expect(r.produtos).toEqual([]);
  });
});
