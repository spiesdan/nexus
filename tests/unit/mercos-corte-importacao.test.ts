import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  corteDaColeta,
  corteDaImportacao,
  numerosAcimaDoCorte,
} from "../../workers/mercos/corte-da-importacao.mjs";

/**
 * O CORTE NÃO PODE VOLTAR A SER max(numero).
 *
 * Produção 08/12/2026: seis pedidos de colisão da 0344/0350 têm `numero`
 * 70001..70006 e `numero_mercos` 19669..19722. Ordenar por `numero` achava
 * 70006 e o coletor parava na página 1 (maior 19903 <= 70006): zero import.
 * O fake ordena pela coluna PEDIDA — se o código voltar a `numero`, devolve
 * 70006 e o teste falha.
 */
type Linha = Record<string, unknown>;

function fakeAdmin(linhas: Linha[]) {
  let tabela = "";
  const filtros: ((l: Linha) => boolean)[] = [];
  let ordem: string | null = null;
  let ascendente = false;
  const q: Record<string, unknown> = {};
  q.select = () => q;
  q.eq = (coluna: string, valor: unknown) => {
    filtros.push((l) => l[coluna] === valor);
    return q;
  };
  q.not = (coluna: string, op: string, valor: unknown) => {
    if (op === "is" && valor === null) filtros.push((l) => l[coluna] != null);
    return q;
  };
  q.order = (coluna: string, opcoes?: { ascending?: boolean }) => {
    ordem = coluna;
    ascendente = opcoes?.ascending ?? false;
    return q;
  };
  q.limit = () => q;
  q.maybeSingle = async () => {
    if (tabela !== "commercial_orders") return { data: null, error: null };
    let filtradas = linhas.filter((l) => filtros.every((f) => f(l)));
    if (ordem) {
      const col = ordem;
      const dir = ascendente ? 1 : -1;
      filtradas = [...filtradas].sort((a, b) => {
        const x = a[col] as number;
        const y = b[col] as number;
        return x === y ? 0 : x < y ? -1 * dir : 1 * dir;
      });
    }
    return { data: filtradas[0] ?? null, error: null };
  };
  return {
    admin: { from: (t: string) => ((tabela = t), q) },
    colunaOrdenada: () => ordem,
  };
}

const COLISAO = {
  organization_id: "org",
  origem: "mercos",
  numero: 70006,
  numero_mercos: 19722,
  created_at: "2026-11-24T10:00:00Z",
};
const ULTIMO = {
  organization_id: "org",
  origem: "mercos",
  numero: 19882,
  numero_mercos: 19882,
  created_at: "2026-11-23T10:00:00Z",
};

describe("corte da importação do Mercos", () => {
  it("usa o maior numero_mercos, não o numero local 70006", async () => {
    const { admin, colunaOrdenada } = fakeAdmin([
      COLISAO,
      ULTIMO,
      {
        organization_id: "org",
        origem: "mercos",
        numero: 1,
        numero_mercos: null,
        created_at: "2026-01-01T00:00:00Z",
      },
    ]);

    const corte = await corteDaImportacao(admin, "org");

    expect(colunaOrdenada()).toBe("numero_mercos");
    expect(corte.maiorNumeroMercos).toBe(19882);
    expect(corte.maiorNumeroMercos).not.toBe(70006);
    // A janela `de` vem da MESMA linha (a do 19882), não da colisão.
    expect(corte.criadoEm).toBe("2026-11-23T10:00:00Z");
  });

  it("com o corte em 19882 a próxima coleta traz 19883+ (e ignora o 19722 já importado)", () => {
    expect(numerosAcimaDoCorte([19722, 19882, 19883, 19903], 19882)).toEqual([19883, 19903]);
  });

  it("sem numero_mercos nenhum, o corte é 0 e a coleta começa do zero", async () => {
    const { admin } = fakeAdmin([]);
    const corte = await corteDaImportacao(admin, "org");
    expect(corte).toEqual({ maiorNumeroMercos: 0, criadoEm: null });
  });
});


describe("corte da coleta — o gatilho real de 05/12", () => {
  it("sem pedido aberto na janela, o corte é o maior numero_mercos (não 70006)", async () => {
    const { admin } = fakeAdmin([COLISAO, ULTIMO]);
    const corte = await corteDaImportacao(admin, "org");

    // revisarDe null é o dia em que o último aberto fechou.
    expect(corteDaColeta({ maiorNumeroMercos: corte.maiorNumeroMercos, revisarDe: null })).toBe(
      19882,
    );
  });

  it("com aberto na janela, o corte recua até ele (não abaixo do maior numero_mercos)", () => {
    expect(corteDaColeta({ maiorNumeroMercos: 19882, revisarDe: 19700 })).toBe(19699);
    expect(corteDaColeta({ maiorNumeroMercos: 19882, revisarDe: 19890 })).toBe(19882);
  });

  it("a revisão também lê/ordena numero_mercos, não o numero visível", () => {
    const fonte = readFileSync(join(process.cwd(), "workers/mercos/main.mjs"), "utf8");
    expect(fonte).toContain('.select("numero_mercos")');
    expect(fonte).toMatch(/\.order\("numero_mercos", \{ ascending: true \}\)/);
  });
});
