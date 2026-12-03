import { describe, expect, it } from "vitest";

import { carregarUltimasComprasAntes } from "./janela";

/**
 * O LOTE NO TETO NÃO PODE VIRAR "CLIENTE NOVO".
 *
 * A consulta em lote ordena por data desc e corta em 2.000 linhas. Se um
 * cliente tiver muitos pedidos, a última compra de outro pode ficar fora do
 * corte — e ele voltaria a ser contado como novo na positivação. O teste
 * simula exatamente esse lote cheio e prova que o ausente é buscado sozinho.
 */
function bancoFalso(args: {
  lote: { contact_id: string; created_at: string }[];
  porContato: Record<string, { created_at: string }[]>;
}) {
  let idsDoLote: string[] | null = null;
  let contato: string | null = null;

  const builder = {
    select: () => builder,
    eq: (coluna: string, valor: string) => {
      if (coluna === "contact_id") contato = valor;
      return builder;
    },
    not: () => builder,
    in: (_coluna: string, ids: string[]) => {
      idsDoLote = ids;
      return builder;
    },
    lt: () => builder,
    order: () => builder,
    limit: (n: number) => {
      if (idsDoLote) {
        idsDoLote = null;
        return Promise.resolve({ data: n === 2000 ? args.lote : [] });
      }
      return Promise.resolve({ data: args.porContato[contato ?? ""] ?? [] });
    },
  };

  return { from: () => builder } as never;
}

describe("carregarUltimasComprasAntes", () => {
  it("lote cheio: busca individualmente o contato que ficou fora do corte", async () => {
    const lote = Array.from({ length: 2000 }, () => ({
      contact_id: "a",
      created_at: "2026-11-30T12:00:00Z",
    }));
    const banco = bancoFalso({
      lote,
      porContato: { b: [{ created_at: "2024-01-01T12:00:00Z" }] },
    });

    const ultima = await carregarUltimasComprasAntes(banco, "org", ["a", "b"], "2026-12-01", 2);
    expect(ultima.get("a")).toBe("2026-11-30");
    expect(ultima.get("b")).toBe("2024-01-01");
  });
});
