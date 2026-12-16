/**
 * Domínio puro da leitura da Carteira: agrupamento canônico por cidade/UF e
 * parser dos filtros. Aqui se prova o que não pode depender de banco:
 *  - Irati/PR e Irati/SC nunca se misturam;
 *  - contato sem UF não ganha UF emprestada (vai para "Sem cidade/UF");
 *  - "Sem cidade/UF" fecha a lista e soma o status de todos os seus contatos;
 *  - `atrasada` (frontend) e `vencida` (contrato) são o mesmo filtro.
 */
import { describe, expect, it } from "vitest";

import {
  agruparCarteiraPorCidadeUf,
  diaDeHojeNoFuso,
  janelaDeHojeNoFuso,
  SEM_CIDADE_UF,
} from "@/lib/contacts/carteira-leitura";
import { contactListQuerySchema } from "@/lib/schemas";

describe("agruparCarteiraPorCidadeUf", () => {
  it("separa Irati/PR de Irati/SC e junta só as grafias da MESMA cidade/UF", () => {
    const grupos = agruparCarteiraPorCidadeUf([
      { cidade: "Irati", uf: "PR", carteira_status: "contatado" },
      { cidade: "IRATI", uf: "PR", carteira_status: "nao_contatado" },
      { cidade: "Irati", uf: "SC", carteira_status: "pedir_retorno" },
      { cidade: "UNIAO DA VITORIA", uf: "PR", carteira_status: "contatado" },
      { cidade: "União da Vitória", uf: "PR", carteira_status: "contatado" },
    ]);

    const iratiPr = grupos.find((g) => g.rotulo === "Irati/PR");
    const iratiSc = grupos.find((g) => g.rotulo === "Irati/SC");
    const uniao = grupos.find((g) => g.rotulo === "União da Vitória/PR");
    expect(iratiPr?.total).toBe(2);
    expect(iratiPr?.por_status).toEqual({ nao_contatado: 1, contatado: 1, pedir_retorno: 0 });
    expect(iratiSc?.total).toBe(1);
    expect(iratiSc?.por_status).toEqual({ nao_contatado: 0, contatado: 0, pedir_retorno: 1 });
    expect(uniao?.total).toBe(2);
    expect(grupos.some((g) => g.rotulo === SEM_CIDADE_UF)).toBe(false);
  });

  it("sem cidade, sem UF ou cidade que não é município vai para 'Sem cidade/UF' (nunca chuta UF)", () => {
    const linhas = [
      // Mafra existe em um único estado no IBGE, mas o contato não tem UF:
      // não pode ganhar SC emprestado.
      { cidade: "Mafra", uf: null, carteira_status: "contatado" },
      { cidade: null, uf: "SC", carteira_status: "nao_contatado" },
      { cidade: "AGROCOMERCIAL SCHULTZ LTDA ME", uf: "SC", carteira_status: "nao_contatado" },
      { cidade: "Canoinhas", uf: "SC", carteira_status: "pedir_retorno" },
    ];
    const grupos = agruparCarteiraPorCidadeUf(linhas);

    expect(grupos.map((g) => g.rotulo)).toEqual(["Canoinhas/SC", SEM_CIDADE_UF]);
    const sem = grupos[grupos.length - 1]!;
    expect(sem).toMatchObject({ cidade: "", uf: "" });
    expect(sem.total).toBe(3);
    expect(sem.por_status).toEqual({ nao_contatado: 2, contatado: 1, pedir_retorno: 0 });
    // Soma dos grupos = total de linhas; nada some pelo caminho.
    expect(grupos.reduce((s, g) => s + g.total, 0)).toBe(linhas.length);
  });

  it("status nulo ou desconhecido cai em nao_contatado; lista vazia devolve zero grupos", () => {
    const grupos = agruparCarteiraPorCidadeUf([
      { cidade: "Canoinhas", uf: "SC", carteira_status: null },
      { cidade: "Canoinhas", uf: "SC", carteira_status: "valor-legado" },
    ]);
    expect(grupos).toHaveLength(1);
    expect(grupos[0]?.por_status).toEqual({ nao_contatado: 2, contatado: 0, pedir_retorno: 0 });
    expect(agruparCarteiraPorCidadeUf([])).toEqual([]);
  });
});

describe("janelaDeHojeNoFuso", () => {
  it("dia de São Paulo (UTC-3): 02h UTC ainda é o dia anterior", () => {
    const agora = new Date("2026-12-15T02:00:00.000Z");
    expect(diaDeHojeNoFuso(agora)).toBe("2026-12-14");
    expect(janelaDeHojeNoFuso(agora)).toEqual({
      de: "2026-12-14T03:00:00.000Z",
      ate: "2026-12-15T03:00:00.000Z",
    });
  });

  it("meio-dia UTC é o mesmo dia e a janela tem 24h", () => {
    const janela = janelaDeHojeNoFuso(new Date("2026-12-15T12:00:00.000Z"));
    expect(janela).toEqual({
      de: "2026-12-15T03:00:00.000Z",
      ate: "2026-12-16T03:00:00.000Z",
    });
    expect(Date.parse(janela.ate) - Date.parse(janela.de)).toBe(24 * 60 * 60 * 1000);
  });
});

describe("contactListQuerySchema — filtros da Carteira", () => {
  it("aceita atrasada como alias de vencida e sem_cidade=1 como booleano", () => {
    expect(contactListQuerySchema.parse({ proxima_acao: "atrasada" }).proxima_acao).toBe("vencida");
    expect(contactListQuerySchema.parse({ proxima_acao: "vencida" }).proxima_acao).toBe("vencida");
    expect(contactListQuerySchema.parse({ sem_cidade: "1" }).sem_cidade).toBe(true);
    expect(contactListQuerySchema.parse({ sem_cidade: "0" }).sem_cidade).toBe(false);
    expect(contactListQuerySchema.parse({}).sem_cidade).toBe(false);
  });

  it("ordenação aceita carteira_status e proxima_acao (apelido de proxima_acao_em)", () => {
    expect(contactListQuerySchema.parse({ order_by: "carteira_status" }).order_by).toBe(
      "carteira_status",
    );
    expect(contactListQuerySchema.parse({ order_by: "proxima_acao" }).order_by).toBe(
      "proxima_acao_em",
    );
    expect(contactListQuerySchema.parse({ order_by: "proxima_acao_em" }).order_by).toBe(
      "proxima_acao_em",
    );
  });

  it("status inválido e situação inválida são 422 (não passam calados)", () => {
    expect(contactListQuerySchema.safeParse({ carteira_status: "foo" }).success).toBe(false);
    expect(contactListQuerySchema.safeParse({ proxima_acao: "depois" }).success).toBe(false);
    expect(contactListQuerySchema.safeParse({ order_by: "cidade" }).success).toBe(false);
  });
});
