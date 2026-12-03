import { describe, expect, it } from "vitest";

import {
  condicaoAtivaExiste,
  condicaoMudou,
  condicaoParaDuplicar,
  normalizaCondicao,
  precisaValidarCondicao,
} from "./condicao-de-pagamento";

type Linha = { nome: string };

function fake(linhas: Linha[], erro: unknown = null) {
  const chamadas: { tabela: string; filtros: [string, unknown][] }[] = [];
  const q: Record<string, unknown> = {};
  let tabela = "";
  let filtros: [string, unknown][] = [];
  q.select = () => q;
  q.eq = (col: string, valor: unknown) => {
    filtros.push([col, valor]);
    return q;
  };
  q.then = (resolve: (r: { data: Linha[] | null; error: unknown }) => unknown) =>
    resolve({ data: filtros.length ? linhas : linhas, error: erro });
  const cliente = {
    from(t: string) {
      tabela = t;
      filtros = [];
      chamadas.push({ tabela, filtros });
      return q;
    },
  };
  return { cliente: cliente as never, chamadas };
}

describe("condição de pagamento — nome cadastrado", () => {
  it("normaliza espaço e caixa", () => {
    expect(normalizaCondicao("  À VISTA ")).toBe("à vista");
    expect(normalizaCondicao("Boleto 14 Dias")).toBe("boleto 14 dias");
  });

  it("aceita o nome ativo sem diferenciar caixa nem espaço", async () => {
    const { cliente } = fake([{ nome: "À VISTA" }, { nome: "BOLETO 14 DIAS" }]);
    await expect(condicaoAtivaExiste(cliente, "org", " boleto 14 dias ")).resolves.toBe(true);
  });

  it("recusa rótulo inventado", async () => {
    const { cliente } = fake([{ nome: "À VISTA" }]);
    await expect(condicaoAtivaExiste(cliente, "org", "INVENTADA 99 DIAS")).resolves.toBe(false);
  });

  it("vazio continua permitido (pedido sem condição)", async () => {
    const { cliente } = fake([]);
    await expect(condicaoAtivaExiste(cliente, "org", "   ")).resolves.toBe(true);
  });

  it("filtra pela organização e só condição ativa do tipo prazo", async () => {
    const { cliente, chamadas } = fake([]);
    await condicaoAtivaExiste(cliente, "org-1", "PIX");
    const filtros = chamadas.flatMap((c) => c.filtros);
    expect(filtros).toContainEqual(["organization_id", "org-1"]);
    expect(filtros).toContainEqual(["tipo", "prazo"]);
    expect(filtros).toContainEqual(["ativo", true]);
  });
});

describe("mudança de condição em pedido antigo", () => {
  it("legado inalterado não exige cadastro", () => {
    expect(condicaoMudou("30/60", " 30/60 ")).toBe(false);
    expect(precisaValidarCondicao("28 dias", "28 dias")).toBe(false);
  });

  it("mudança exige validação; vazio não", () => {
    expect(precisaValidarCondicao("30/60", "PIX")).toBe(true);
    expect(precisaValidarCondicao("30/60", "")).toBe(false);
  });

  it("duplicar só copia condição que ainda existe ativa", () => {
    expect(condicaoParaDuplicar("PIX", true)).toBe("PIX");
    expect(condicaoParaDuplicar("30/60 legado", false)).toBeUndefined();
    expect(condicaoParaDuplicar(null, true)).toBeUndefined();
  });
});
