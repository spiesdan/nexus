/**
 * CARTEIRA DE CLIENTES — domínio puro (sem React).
 *
 * Trava o que a tela não pode errar: URL preservando filtros, cidade canônica
 * IBGE com Irati/PR × Irati/SC separados, contato sem UF no grupo "Sem
 * cidade/UF", CNPJ só com 14 dígitos E DV válido (nunca CPF), próxima ação
 * atrasada/hoje/sem e agrupamento somando contagens por status.
 */
import { describe, expect, it } from "vitest";
import { format } from "date-fns";

import type { CidadeCanonica } from "@/lib/contacts/cidades";
import {
  SEM_CIDADE_UF,
  SEM_CIDADE_UF_VALOR,
  agruparContatosDaCarteira,
  cnpjValidoDoContato,
  cidadeDoContato,
  lerFiltrosDaCarteira,
  montarFiltrosApiCarteira,
  montarQueryCarteira,
  normalizarResumoCarteira,
  ordenarContatosDaCarteira,
  paramsDaApiCarteira,
  proximaAcaoDoContato,
  rotuloTipoTentativa,
  situacaoDaProximaAcao,
  statusDaCarteira,
  totalDaCarteira,
  type ContatoDaCarteira,
  type EstadoFiltrosCarteira,
} from "@/lib/contacts/carteira";

const CIDADES: CidadeCanonica[] = [
  {
    nome: "Irati",
    uf: "PR",
    rotulo: "Irati/PR",
    variantes: ["Irati", "IRATI", "Irati, Paraná"],
  },
  {
    nome: "Irati",
    uf: "SC",
    rotulo: "Irati/SC",
    variantes: ["Irati", "IRATI"],
  },
  {
    nome: "Canoinhas",
    uf: "SC",
    rotulo: "Canoinhas/SC",
    variantes: ["Canoinhas", "CANOINHAS"],
  },
];

function contato(over: Partial<ContatoDaCarteira> & { id: string }): ContatoDaCarteira {
  return {
    organization_id: "org-1",
    name: null,
    display_name: `Cliente ${over.id}`,
    email: null,
    email_normalized: null,
    phone_number: null,
    cpf_hash: null,
    cnpj: null,
    birthdate: null,
    tipo_pessoa: null,
    fantasia: null,
    ie: null,
    regime: null,
    logradouro: null,
    numero_end: null,
    complemento: null,
    bairro: null,
    cidade: null,
    uf: null,
    cep: null,
    is_blocked: false,
    blocked_reason: null,
    is_anonymized: false,
    anonymized_at: null,
    is_merged_into: null,
    merged_at: null,
    consent: {},
    tags: [],
    source: "manual",
    source_metadata: {},
    limite_credito_cents: null,
    condicao_pagamento: null,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    last_activity_at: null,
    ...over,
  };
}

function dataLocal(offsetDias: number, hora = 12): Date {
  const d = new Date();
  d.setDate(d.getDate() + offsetDias);
  d.setHours(hora, 0, 0, 0);
  return d;
}

describe("filtros da Carteira — URL e API", () => {
  const estado: EstadoFiltrosCarteira = {
    busca: "silva",
    cidade: "Irati/PR",
    status: "nao_contatado",
    proximaAcao: "atrasada",
    agrupar: "lista",
  };

  it("lê os searchParams e descarta valores inválidos", () => {
    expect(lerFiltrosDaCarteira(null)).toEqual({
      busca: "",
      cidade: "",
      status: "",
      proximaAcao: "",
      agrupar: "rota",
    });
    expect(
      lerFiltrosDaCarteira({
        busca: "  silva ",
        cidade: "Irati/PR",
        uf: "PR",
        status: "nao_contatado",
        acao: "atrasada",
        agrupar: "lista",
      }),
    ).toEqual(estado);
    expect(
      lerFiltrosDaCarteira({
        cidade: "Irati",
        uf: "sc",
        status: "status_que_nao_existe",
        acao: "depois",
        agrupar: "outro",
      }),
    ).toEqual({
      busca: "",
      cidade: "Irati/SC",
      status: "",
      proximaAcao: "",
      agrupar: "rota",
    });
  });

  it("nunca aceita cidade crua sem UF; aceita 'Sem cidade/UF' pelo valor especial", () => {
    expect(lerFiltrosDaCarteira({ cidade: "Irati" }).cidade).toBe("");
    expect(lerFiltrosDaCarteira({ cidade: "Irati/Paraná" }).cidade).toBe("");
    expect(lerFiltrosDaCarteira({ cidade: SEM_CIDADE_UF }).cidade).toBe(SEM_CIDADE_UF_VALOR);
    expect(lerFiltrosDaCarteira({ cidade: SEM_CIDADE_UF_VALOR }).cidade).toBe(
      SEM_CIDADE_UF_VALOR,
    );
  });

  it("monta a query string preservando o recorte e volta igual ao estado", () => {
    const qs = montarQueryCarteira(estado);
    const params = new URLSearchParams(qs);
    expect(params.get("busca")).toBe("silva");
    expect(params.get("cidade")).toBe("Irati/PR");
    expect(params.get("uf")).toBe("PR");
    expect(params.get("status")).toBe("nao_contatado");
    expect(params.get("acao")).toBe("atrasada");
    expect(params.get("agrupar")).toBe("lista");
    expect(lerFiltrosDaCarteira(params)).toEqual(estado);

    // Padrão não polui a URL.
    expect(
      montarQueryCarteira({
        busca: "",
        cidade: "",
        status: "",
        proximaAcao: "",
        agrupar: "rota",
      }),
    ).toBe("");
  });

  it("Irati/PR e Irati/SC geram filtros de API distintos, com as variantes da UF certa", () => {
    const base = { busca: "", status: "" as const, proximaAcao: "" as const, agrupar: "rota" as const };
    const pr = montarFiltrosApiCarteira({ ...base, cidade: "Irati/PR" }, CIDADES);
    const sc = montarFiltrosApiCarteira({ ...base, cidade: "Irati/SC" }, CIDADES);

    expect(pr.uf).toBe("PR");
    expect(sc.uf).toBe("SC");
    expect(pr.cidade).toEqual(["Irati", "IRATI", "Irati, Paraná"]);
    expect(sc.cidade).toEqual(["Irati", "IRATI"]);
    // O parâmetro repetido é o contrato do `IN (...)` do handler.
    const qs = paramsDaApiCarteira(pr, { limit: 25, cursor: "abc" });
    expect(qs.getAll("cidade")).toEqual(["Irati", "IRATI", "Irati, Paraná"]);
    expect(qs.get("uf")).toBe("PR");
    expect(qs.get("limit")).toBe("25");
    expect(qs.get("cursor")).toBe("abc");
  });

  it("'Sem cidade/UF' vira sem_cidade=1 e não manda cidade/uf; busca/status/ação seguem", () => {
    const filtros = montarFiltrosApiCarteira(
      {
        busca: "12345678000195",
        cidade: SEM_CIDADE_UF_VALOR,
        status: "pedir_retorno",
        proximaAcao: "hoje",
        agrupar: "rota",
      },
      CIDADES,
    );
    expect(filtros).toEqual({
      search: "12345678000195",
      sem_cidade: true,
      carteira_status: "pedir_retorno",
      proxima_acao: "hoje",
    });
    const qs = paramsDaApiCarteira(filtros);
    expect(qs.get("sem_cidade")).toBe("1");
    expect(qs.getAll("cidade")).toEqual([]);
    expect(qs.get("uf")).toBeNull();
    expect(qs.get("search")).toBe("12345678000195");
    expect(qs.get("carteira_status")).toBe("pedir_retorno");
    expect(qs.get("proxima_acao")).toBe("hoje");
  });

  it("cidade fora da lista canônica ainda vai qualificada Nome/UF (nunca crua)", () => {
    const filtros = montarFiltrosApiCarteira(
      {
        busca: "",
        cidade: "Imbituva/PR",
        status: "",
        proximaAcao: "",
        agrupar: "rota",
      },
      CIDADES,
    );
    expect(filtros).toEqual({ cidade: ["Imbituva"], uf: "PR" });
  });
});

describe("campos da linha da Carteira", () => {
  it("CNPJ só aparece com 14 dígitos e DV válido; CPF e inválido caem em null", () => {
    expect(cnpjValidoDoContato(contato({ id: "1", cnpj: "12345678000195" }))).toBe(
      "12.345.678/0001-95",
    );
    // 14 dígitos com DV inválido.
    expect(cnpjValidoDoContato(contato({ id: "2", cnpj: "11222333000190" }))).toBeNull();
    // CPF de 11 dígitos, inclusive guardado nos metadados do Mercos.
    expect(
      cnpjValidoDoContato(
        contato({
          id: "3",
          cnpj: "42040906991",
          source_metadata: { mercos: { documento: "42040906991" } },
        }),
      ),
    ).toBeNull();
    // CNPJ válido só nos metadados do Mercos.
    expect(
      cnpjValidoDoContato(
        contato({
          id: "4",
          source_metadata: { mercos: { documento: "11222333000181" } },
        }),
      ),
    ).toBe("11.222.333/0001-81");
  });

  it("cidade/UF canônica separa Irati/PR de Irati/SC e manda sem UF para 'Sem cidade/UF'", () => {
    expect(cidadeDoContato({ cidade: "IRATI", uf: "PR" }).rotulo).toBe("Irati/PR");
    expect(cidadeDoContato({ cidade: "Irati", uf: "SC" }).rotulo).toBe("Irati/SC");
    expect(cidadeDoContato({ cidade: "Irati", uf: null }).rotulo).toBe(SEM_CIDADE_UF);
    expect(cidadeDoContato({ cidade: "Irati", uf: null }).rotulo).not.toBe("Irati/PR");
    expect(cidadeDoContato({ cidade: null, uf: "PR" }).rotulo).toBe(SEM_CIDADE_UF);
    expect(cidadeDoContato({ cidade: "Lugar Que Não Existe", uf: "PR" }).rotulo).toBe(
      SEM_CIDADE_UF,
    );
  });

  it("status ausente/inválido cai em não contatado (default da migration)", () => {
    expect(statusDaCarteira({})).toBe("nao_contatado");
    expect(statusDaCarteira({ carteira_status: "contatado" })).toBe("contatado");
    expect(statusDaCarteira({ carteira_status: "pedir_retorno" })).toBe("pedir_retorno");
    expect(statusDaCarteira({ carteira_status: "qualquer" })).toBe("nao_contatado");
  });

  it("próxima ação lê objeto derivado ou colunas e classifica atrasada/hoje/futura/sem", () => {
    const agora = dataLocal(0, 15);
    const atrasada = dataLocal(-2).toISOString();
    const hoje = dataLocal(0, 9).toISOString();
    const futura = dataLocal(3).toISOString();

    expect(situacaoDaProximaAcao(atrasada, agora)).toBe("atrasada");
    expect(situacaoDaProximaAcao(hoje, agora)).toBe("hoje");
    expect(situacaoDaProximaAcao(futura, agora)).toBe("futura");
    expect(situacaoDaProximaAcao(null, agora)).toBe("sem");
    expect(situacaoDaProximaAcao("data-invalida", agora)).toBe("sem");

    expect(proximaAcaoDoContato(contato({ id: "a" }))).toBeNull();
    expect(
      proximaAcaoDoContato(
        contato({
          id: "b",
          proxima_acao_em: futura,
          proxima_acao_nota: "Ligar de novo",
        }),
      ),
    ).toEqual({ em: futura, nota: "Ligar de novo" });
    expect(
      proximaAcaoDoContato(
        contato({ id: "c", proxima_acao: { em: hoje, nota: "Enviar proposta" } }),
      ),
    ).toEqual({ em: hoje, nota: "Enviar proposta" });
  });

  it("rótulo do tipo de tentativa e data curta", () => {
    expect(rotuloTipoTentativa("ligacao")).toBe("Ligação");
    expect(rotuloTipoTentativa("whatsapp")).toBe("WhatsApp");
    expect(rotuloTipoTentativa("E-mail")).toBe("E-mail");
    expect(rotuloTipoTentativa(null)).toBe("Tentativa");
    expect(rotuloTipoTentativa("visita_presencial")).toBe("visita_presencial");
    const d = new Date(2026, 11, 12, 12, 0, 0);
    expect(format(d, "dd/MM/yyyy")).toBe("12/12/2026");
  });
});

describe("agrupamento por rota — cidade/UF", () => {
  const contatos: ContatoDaCarteira[] = [
    contato({
      id: "pr-1",
      display_name: "Zeta Irati PR",
      cidade: "Irati",
      uf: "PR",
      carteira_status: "nao_contatado",
    }),
    contato({
      id: "pr-2",
      display_name: "Alfa Irati PR",
      cidade: "IRATI",
      uf: "PR",
      carteira_status: "contatado",
    }),
    contato({
      id: "pr-3",
      display_name: "Beta Irati PR",
      cidade: "Irati",
      uf: "PR",
      carteira_status: "pedir_retorno",
    }),
    contato({
      id: "sc-1",
      display_name: "Gama Irati SC",
      cidade: "Irati",
      uf: "SC",
      carteira_status: "contatado",
    }),
    contato({
      id: "sem-1",
      display_name: "Sem cidade Um",
      cidade: null,
      uf: null,
      carteira_status: "nao_contatado",
    }),
    contato({
      id: "sem-2",
      display_name: "Sem UF Dois",
      cidade: "Irati",
      uf: null,
      carteira_status: "nao_contatado",
    }),
  ];

  const resumo = normalizarResumoCarteira({
    data: {
      grupos: [
        {
          cidade: "Irati",
          uf: "PR",
          total: 12,
          nao_contatado: 3,
          contatado: 6,
          pedir_retorno: 3,
        },
        { cidade: "Irati", uf: "SC", total: 4, nao_contatado: 1, contatado: 2, pedir_retorno: 1 },
        { cidade: "Canoinhas", uf: "SC", total: 2, nao_contatado: 2, contatado: 0, pedir_retorno: 0 },
        { cidade: null, uf: null, total: 5, nao_contatado: 5, contatado: 0, pedir_retorno: 0 },
      ],
    },
  });

  it("normaliza {data:{grupos}} e mapa por rótulo", () => {
    expect(resumo).toHaveLength(4);
    expect(resumo[0]).toMatchObject({
      rotulo: "Irati/PR",
      total: 12,
      nao_contatado: 3,
      contatado: 6,
      pedir_retorno: 3,
    });
    expect(resumo[3]!.rotulo).toBe(SEM_CIDADE_UF);

    const mapa = normalizarResumoCarteira({
      data: { "Irati/PR": { total: 2, nao_contatado: 2 } },
    });
    expect(mapa).toEqual([
      {
        cidade: "Irati",
        uf: "PR",
        rotulo: "Irati/PR",
        total: 2,
        nao_contatado: 2,
        contatado: 0,
        pedir_retorno: 0,
      },
    ]);
  });

  it("separa Irati/PR de Irati/SC, põe sem UF em 'Sem cidade/UF' e não renderiza grupo vazio", () => {
    const grupos = agruparContatosDaCarteira(contatos, resumo);
    // Ordem alfabética pt-BR; Canoinhas não tem item carregado e não aparece.
    expect(grupos.map((g) => g.rotulo)).toEqual(["Irati/PR", "Irati/SC", SEM_CIDADE_UF]);

    const pr = grupos[0]!;
    expect(pr.contatos.map((c) => c.id)).toEqual(["pr-2", "pr-3", "pr-1"]);
    // Total e contagens por status vêm do resumo do recorte.
    expect(pr.total).toBe(12);
    expect(pr).toMatchObject({ nao_contatado: 3, contatado: 6, pedir_retorno: 3 });
    expect(pr.mostrando).toBe(3);
    expect(pr.temMais).toBe(true);

    const sc = grupos[1]!;
    expect(sc.contatos.map((c) => c.id)).toEqual(["sc-1"]);
    expect(sc.total).toBe(4);
    expect(sc).toMatchObject({ nao_contatado: 1, contatado: 2, pedir_retorno: 1 });

    const sem = grupos[2]!;
    expect(sem.rotulo).toBe(SEM_CIDADE_UF);
    // Contato com cidade mas sem UF não pode sumir nem ganhar UF inventada.
    expect(sem.contatos.map((c) => c.id)).toEqual(["sem-1", "sem-2"]);
    expect(sem.total).toBe(5);
    expect(sem.nao_contatado).toBe(5);
    // Nenhum contato de Irati/SC entrou no grupo de Irati/PR e vice-versa.
    expect(pr.contatos.some((c) => c.uf === "SC")).toBe(false);
    expect(sc.contatos.some((c) => c.uf === "PR")).toBe(false);
  });

  it("sem resumo, conta pelos itens carregados", () => {
    const grupos = agruparContatosDaCarteira(contatos, null);
    const pr = grupos.find((g) => g.rotulo === "Irati/PR")!;
    expect(pr.total).toBe(3);
    expect(pr).toMatchObject({ nao_contatado: 1, contatado: 1, pedir_retorno: 1 });
    expect(pr.temMais).toBe(false);
    expect(totalDaCarteira(contatos.length, null)).toBe(6);
    expect(totalDaCarteira(1, resumo)).toBeGreaterThanOrEqual(23);
  });

  it("lista única ordena todos por nome em pt-BR", () => {
    const ordenados = ordenarContatosDaCarteira(contatos);
    expect(ordenados.map((c) => c.display_name)).toEqual([
      "Alfa Irati PR",
      "Beta Irati PR",
      "Gama Irati SC",
      "Sem cidade Um",
      "Sem UF Dois",
      "Zeta Irati PR",
    ]);
  });
});
