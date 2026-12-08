import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  corteDaColeta,
  corteDaImportacao,
  numerosAcimaDoCorte,
  resolverAlvosDeRevisao,
  revisaoCaiuParaColetaNormal,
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


function fakeAlvos(linhas: Linha[]) {
  let filtradas: Linha[] = [];
  const q: Record<string, unknown> = {};
  q.select = () => q;
  q.eq = () => q;
  q.or = (expr: string) => {
    const grupos = [...expr.matchAll(/\.in\.\(([^)]*)\)/g)].map(
      (m) => new Set((m[1] ?? "").split(",").map(Number)),
    );
    filtradas = linhas.filter(
      (l) => grupos[0]?.has(l.numero as number) || grupos[1]?.has(l.numero_mercos as number),
    );
    return q;
  };
  q.order = () => q;
  q.then = (resolve: (r: { data: Linha[]; error: null }) => void) =>
    resolve({ data: filtradas, error: null });
  return { from: () => q };
}

describe("revisão manual — número visível vira numero_mercos", () => {
  it("alvo 70006 (o que a tela mostra) revisa o Mercos 19722", async () => {
    const r = await resolverAlvosDeRevisao(fakeAlvos([COLISAO, ULTIMO]), "org", [70006]);
    expect([...r.alvoMercos]).toEqual([19722]);
    expect(r.revisarDe).toBe(19722);
  });

  it("alvo 19722 (número do Mercos) também revisa o mesmo pedido", async () => {
    const r = await resolverAlvosDeRevisao(fakeAlvos([COLISAO, ULTIMO]), "org", [19722]);
    expect([...r.alvoMercos]).toEqual([19722]);
  });

  it("misto: 70006 e 19882 viram 19722 e 19882; o corte é o menor", async () => {
    const r = await resolverAlvosDeRevisao(fakeAlvos([COLISAO, ULTIMO]), "org", [70006, 19882]);
    expect([...r.alvoMercos].sort((a, b) => a - b)).toEqual([19722, 19882]);
    expect(r.revisarDe).toBe(19722);
  });

  it("alvo ainda não importado passa como veio (recuperação por número)", async () => {
    const r = await resolverAlvosDeRevisao(fakeAlvos([COLISAO]), "org", [19999]);
    expect([...r.alvoMercos]).toEqual([19999]);
  });
});


const LOCAL = {
  organization_id: "org",
  origem: "manual",
  numero: 5000,
  numero_mercos: null,
  created_at: "2026-11-01T10:00:00Z",
};

describe("revisão manual — alvo local não derruba a run", () => {
  it("alvo que só casa pedido local vira ignorado (não vira número do Mercos)", async () => {
    const r = await resolverAlvosDeRevisao(fakeAlvos([LOCAL]), "org", [5000]);
    expect(r.alvoMercos.size).toBe(0);
    expect(r.ignorados).toEqual([5000]);
    expect(r.revisarDe).toBeNull();
  });

  it("alvo misto revisa o do Mercos e registra o local", async () => {
    const r = await resolverAlvosDeRevisao(fakeAlvos([LOCAL, COLISAO]), "org", [5000, 70006]);
    expect([...r.alvoMercos]).toEqual([19722]);
    expect(r.ignorados).toEqual([5000]);
    expect(r.revisarDe).toBe(19722);
  });
});


describe("a run avisa quando cai para a coleta normal", () => {
  it("todos os alvos locais: caiu (não silencioso)", () => {
    expect(
      revisaoCaiuParaColetaNormal({
        alvosVisiveis: [5000],
        alvoMercos: new Set(),
        ignorados: [5000],
      }),
    ).toBe(true);
  });

  it("misto: não caiu, o do Mercos revisa", () => {
    expect(
      revisaoCaiuParaColetaNormal({
        alvosVisiveis: [5000, 70006],
        alvoMercos: new Set([19722]),
        ignorados: [5000],
      }),
    ).toBe(false);
  });

  it("sem alvo manual ou alvo ainda não importado: não é queda", () => {
    expect(
      revisaoCaiuParaColetaNormal({ alvosVisiveis: [], alvoMercos: new Set(), ignorados: [] }),
    ).toBe(false);
    expect(
      revisaoCaiuParaColetaNormal({
        alvosVisiveis: [19999],
        alvoMercos: new Set([19999]),
        ignorados: [],
      }),
    ).toBe(false);
  });
});
