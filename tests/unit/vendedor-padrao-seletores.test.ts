/**
 * CONTA DE SISTEMA NÃO APARECE NO SELETOR DE VENDEDOR.
 *
 * `vende=false` tira a conta de Pedidos/Comissões/Faturamento SEM mexer em
 * role. O assignable de tarefa fica de fora de propósito: ele lista motorista,
 * e motorista também não vende.
 *
 * O teste lê o código porque a query mora em server component; o que se cobra é
 * a presença do filtro junto dos outros dois que já existiam (viewer e
 * revogado) — um `.eq` esquecido numa das três telas é exatamente o defeito que
 * a decisão do dono não pode ter.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const raiz = process.cwd();
const ler = (p: string) => readFileSync(path.join(raiz, p), "utf8");

const TELAS = [
  "app/app/pedidos/page.tsx",
  "app/app/comissoes/page.tsx",
  "app/app/faturamento/page.tsx",
];

describe("seletores de vendedor", () => {
  it.each(TELAS)("%s filtra vende=true, viewer e revogado", (arquivo) => {
    const fonte = ler(arquivo);
    expect(fonte).toContain('.eq("vende", true)');
    expect(fonte).toContain('.neq("role", "viewer")');
    expect(fonte).toContain('.is("revoked_at", null)');
  });

  it("assignable de tarefa NÃO ganha o filtro (lista motorista)", () => {
    const fonte = ler("app/api/v1/team/assignable/route.ts");
    expect(fonte).not.toContain('.eq("vende", true)');
  });
});
