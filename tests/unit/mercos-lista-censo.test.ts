import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { lerListaDoCenso } from "../../workers/mercos/lista-censo.mjs";

/**
 * O CENSO REUSADO NA COLETA DIRIGIDA.
 *
 * O worker grava a lista uma vez e, para abrir o detalhe de um punhado de
 * números, lê ESTE JSONL em vez de varrer a lista inteira de novo. O formato
 * é o medido em 08/12/2026: `numero`, `id_mercos`, `cliente_nome`,
 * `data_emissao: null`, `status`, `vendedor`. Linha quebrada ou número 0 não
 * pode virar pedido.
 */
function arquivo(linhas: string): string {
  const dir = mkdtempSync(join(tmpdir(), "censo-mercos-"));
  const caminho = join(dir, "lista.jsonl");
  writeFileSync(caminho, linhas, "utf8");
  return caminho;
}

describe("lista do censo lida do JSONL", () => {
  it("mapeia o formato real para o formato do detalhe", () => {
    const caminho = arquivo(
      [
        JSON.stringify({
          numero: 19916,
          id_mercos: "123",
          cliente_nome: "CLIENTE TESTE",
          data_emissao: null,
          status: "Concluído",
          vendedor: "ANA",
        }),
        JSON.stringify({ numero: 19915, id_mercos: "124", cliente_nome: null }),
      ].join("\n") + "\n",
    );

    expect(lerListaDoCenso(caminho)).toEqual([
      {
        id: "123",
        numero: 19916,
        razao_lista: "CLIENTE TESTE",
        fantasia_lista: null,
        data_emissao_lista: null,
        status: "Concluído",
        vendedor_lista: "ANA",
      },
      {
        id: "124",
        numero: 19915,
        razao_lista: null,
        fantasia_lista: null,
        data_emissao_lista: null,
        status: null,
        vendedor_lista: null,
      },
    ]);
  });

  it("descarta linha quebrada e número inválido sem inventar pedido", () => {
    const caminho = arquivo(
      [
        "{quebrada",
        JSON.stringify({ numero: 0, id_mercos: "0" }),
        JSON.stringify({ numero: "19916" }),
        JSON.stringify({ numero: 19916, id_mercos: "ok" }),
      ].join("\n") + "\n",
    );

    expect(lerListaDoCenso(caminho).map((p) => p.numero)).toEqual([19916]);
  });

  it("arquivo ausente é erro explícito", () => {
    expect(() => lerListaDoCenso("/tmp/nao-existe-lista-mercos.jsonl")).toThrow(/ausente/);
  });
});
