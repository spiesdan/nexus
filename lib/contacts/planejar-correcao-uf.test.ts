import { describe, expect, it } from "vitest";

import {
  contatosQuePrecisamDeCep,
  montarPlano,
  nomeDoMunicipio,
  normalizarUf,
  precisaDeProvaCep,
  serializarItensCorrigiveis,
  type ContatoParaCorrecaoUf,
  type ProvaCep,
} from "./planejar-correcao-uf";

function contato(extra: Partial<ContatoParaCorrecaoUf> & { id: string }): ContatoParaCorrecaoUf {
  return { cidade: "Imbituva", uf: "SC", cep: null, ...extra };
}

function montar(
  contatos: ContatoParaCorrecaoUf[],
  opcoes: { notas?: string[]; ceps?: Record<string, ProvaCep> } = {},
) {
  return montarPlano(contatos, {
    contatosComNota: new Set(opcoes.notas ?? []),
    provasCep: new Map(Object.entries(opcoes.ceps ?? {})),
  });
}

function um(
  contatoUnico: ContatoParaCorrecaoUf,
  opcoes: { notas?: string[]; ceps?: Record<string, ProvaCep> } = {},
) {
  return montar([contatoUnico], opcoes);
}

const CEP_IRATI_PR: ProvaCep = {
  estado: "ok",
  cep: "89460000",
  localidade: "Irati",
  uf: "PR",
};

const CEP_IRATI_SC: ProvaCep = {
  estado: "ok",
  cep: "89460000",
  localidade: "Irati",
  uf: "SC",
};

describe("fora — anonimizado ou mesclado", () => {
  it("anonimizado fica fora e some da conta de corrigíveis", () => {
    const p = um(contato({ id: "c1", is_anonymized: true }));
    expect(p.resumo).toMatchObject({ fora: 1, corrigiveis: 0, total: 1 });
    expect(p.itens[0]).toMatchObject({
      categoria: "fora",
      cidade: null,
      ufAtual: null,
      motivo: expect.stringContaining("anonimizado"),
    });
  });

  it("mesclado fica fora mesmo com UF errada", () => {
    const p = um(contato({ id: "c2", is_merged_into: "destino" }));
    expect(p.resumo.fora).toBe(1);
    expect(p.itens[0]?.motivo).toContain("mesclado");
  });

  it("anonimizado vence a barreira de nota (LGPD antes de qualquer escrita)", () => {
    const p = um(contato({ id: "c3", is_anonymized: true }), { notas: ["c3"] });
    expect(p.itens[0]?.categoria).toBe("fora");
    expect(p.resumo.barrados_nota).toBe(0);
  });
});

describe("sem cidade e já correto — não viram item", () => {
  it("contato sem cidade é contado, não inventado", () => {
    const p = um(contato({ id: "c1", cidade: null, uf: "SC" }));
    expect(p.itens).toHaveLength(0);
    expect(p.resumo.sem_cidade).toBe(1);
  });

  it("Mafra/SC já está certo", () => {
    const p = um(contato({ id: "c1", cidade: "Mafra", uf: "SC" }));
    expect(p.itens).toHaveLength(0);
    expect(p.resumo.ja_corretos).toBe(1);
  });

  it("já correto com nota emitida NÃO é barrado: não há escrita a barrar", () => {
    const p = um(contato({ id: "c1", cidade: "Mafra", uf: "SC" }), { notas: ["c1"] });
    expect(p.resumo.ja_corretos).toBe(1);
    expect(p.resumo.barrados_nota).toBe(0);
  });

  it("homônimo com CEP que confirma a UF atual já está certo", () => {
    const p = um(contato({ id: "c1", cidade: "Irati", uf: "SC", cep: "89460-000" }), {
      ceps: { c1: CEP_IRATI_SC },
    });
    expect(p.itens).toHaveLength(0);
    expect(p.resumo.ja_corretos).toBe(1);
  });
});

describe("corrigível pelo nome único do IBGE", () => {
  it("Imbituva/SC vira PR, com código IBGE na prova", () => {
    // Mata a mutação que aceita a UF crua sem resolver o município.
    const p = um(contato({ id: "c1", cidade: "Imbituva", uf: "SC" }));
    expect(p.resumo.corrigiveis).toBe(1);
    expect(p.itens[0]).toMatchObject({
      categoria: "corrigivel",
      ufAtual: "SC",
      ufCorreta: "PR",
      regra: "nome_unico_ibge",
      prova: {
        fonte: "ibge",
        municipio: "Imbituva",
        codigo_ibge: "4110102",
        ufs_possiveis: ["PR"],
      },
    });
  });

  it("UF vazia entra pelo nome único", () => {
    const p = um(contato({ id: "c1", cidade: "Canoinhas", uf: null }));
    expect(p.itens[0]).toMatchObject({
      categoria: "corrigivel",
      ufAtual: null,
      ufCorreta: "SC",
      regra: "nome_unico_ibge",
    });
    expect(p.itens[0]?.motivo).toContain("UF vazia");
  });

  it("UF em minúscula não é divergência", () => {
    const p = um(contato({ id: "c1", cidade: "Canoinhas", uf: "sc" }));
    expect(p.resumo.ja_corretos).toBe(1);
  });

  it("UF inválida é corrigida quando o nome é único", () => {
    const p = um(contato({ id: "c1", cidade: "Canoinhas", uf: "X" }));
    expect(p.itens[0]).toMatchObject({ categoria: "corrigivel", ufAtual: "X", ufCorreta: "SC" });
  });

  it("cidade com estado por extenso e UF nula resolve pelo nome", () => {
    const p = um(contato({ id: "c1", cidade: "Canoinhas, Santa Catarina", uf: null }));
    expect(p.itens[0]).toMatchObject({ categoria: "corrigivel", ufCorreta: "SC" });
  });

  it("nome com acento e UF errada corrige pela tabela normalizada", () => {
    const p = um(contato({ id: "c1", cidade: "União da Vitória", uf: "SC" }));
    expect(p.itens[0]).toMatchObject({ categoria: "corrigivel", ufCorreta: "PR" });
  });

  it("nota viva/emitida barra a escrita mesmo com nome único", () => {
    // Mata a mutação que remove a barreira de NF-e do planejador.
    const p = um(contato({ id: "c1" }), { notas: ["c1"] });
    expect(p.resumo.barrados_nota).toBe(1);
    expect(p.resumo.corrigiveis).toBe(0);
    expect(p.itens[0]).toMatchObject({
      categoria: "barrado_nota",
      ufCorreta: "PR",
      regra: "nome_unico_ibge",
    });
  });
});

describe("revisar_homonimo — sem prova de CEP o nome não escolhe", () => {
  it("Irati/SC sem CEP fica em revisão", () => {
    const p = um(contato({ id: "c1", cidade: "Irati", uf: "SC" }));
    expect(p.resumo.revisar_homonimo).toBe(1);
    expect(p.itens[0]).toMatchObject({ categoria: "revisar_homonimo", ufCorreta: null });
    expect(p.itens[0]?.motivo).toContain("PR, SC");
  });

  it("Irati com UF vazia e sem CEP também fica em revisão", () => {
    const p = um(contato({ id: "c1", cidade: "Irati", uf: null }));
    expect(p.itens[0]?.categoria).toBe("revisar_homonimo");
  });

  it("Palmeira/SC sem CEP fica em revisão", () => {
    const p = um(contato({ id: "c1", cidade: "Palmeira", uf: "SC" }));
    expect(p.itens[0]?.categoria).toBe("revisar_homonimo");
  });

  it("CEP não encontrado não vira prova", () => {
    const p = um(contato({ id: "c1", cidade: "Irati", uf: "SC", cep: "00000-000" }), {
      ceps: { c1: { estado: "nao_encontrado" } },
    });
    expect(p.itens[0]?.categoria).toBe("revisar_homonimo");
    expect(p.itens[0]?.motivo).toContain("não foi encontrado");
  });

  it("CEP indisponível não vira prova", () => {
    const p = um(contato({ id: "c1", cidade: "Irati", uf: "SC", cep: "89460-000" }), {
      ceps: { c1: { estado: "indisponivel" } },
    });
    expect(p.itens[0]?.categoria).toBe("revisar_homonimo");
    expect(p.itens[0]?.motivo).toContain("indisponível");
  });

  it("CEP ausente é declarado no motivo", () => {
    const p = um(contato({ id: "c1", cidade: "Irati", uf: "SC" }), {
      ceps: { c1: { estado: "ausente" } },
    });
    expect(p.itens[0]?.categoria).toBe("revisar_homonimo");
    expect(p.itens[0]?.motivo).toContain("não tem CEP");
  });
});

describe("corrigível pelo CEP — o desempate do homônimo", () => {
  it("Irati/SC com CEP de Irati/PR vira PR e grava a prova ViaCEP", () => {
    const p = um(contato({ id: "c1", cidade: "Irati", uf: "SC", cep: "89460-000" }), {
      ceps: { c1: CEP_IRATI_PR },
    });
    expect(p.resumo.corrigiveis).toBe(1);
    expect(p.itens[0]).toMatchObject({
      categoria: "corrigivel",
      ufAtual: "SC",
      ufCorreta: "PR",
      regra: "cep_viacep",
      prova: {
        fonte: "viacep",
        cep: "89460000",
        localidade: "Irati",
        uf_confirmada: "PR",
        ufs_possiveis: ["PR", "SC"],
      },
    });
  });

  it("Irati com UF vazia e CEP de PR é corrigível", () => {
    const p = um(contato({ id: "c1", cidade: "Irati", uf: null, cep: "89460-000" }), {
      ceps: { c1: CEP_IRATI_PR },
    });
    expect(p.itens[0]).toMatchObject({ categoria: "corrigivel", ufAtual: null, ufCorreta: "PR" });
  });

  it("UF fora das possíveis (SP para Irati) não autoriza escrita", () => {
    // Mata a mutação que remove a checagem de UF possível.
    const p = um(contato({ id: "c1", cidade: "Irati", uf: "SC", cep: "01000-000" }), {
      ceps: { c1: { estado: "ok", cep: "01000000", localidade: "Irati", uf: "SP" } },
    });
    expect(p.itens[0]?.categoria).toBe("revisar_sem_prova");
    expect(p.itens[0]?.motivo).toContain("fora das UFs possíveis");
  });

  it("CEP de outra cidade não autoriza escrita", () => {
    // Mata a mutação que remove a comparação de localidade.
    const p = um(contato({ id: "c1", cidade: "Irati", uf: "SC", cep: "89460-000" }), {
      ceps: { c1: { estado: "ok", cep: "89460000", localidade: "Mafra", uf: "SC" } },
    });
    expect(p.itens[0]?.categoria).toBe("revisar_sem_prova");
    expect(p.itens[0]?.motivo).toContain("não para");
  });

  it("CEP com UF vazia não autoriza escrita", () => {
    const p = um(contato({ id: "c1", cidade: "Irati", uf: "SC", cep: "89460-000" }), {
      ceps: { c1: { estado: "ok", cep: "89460000", localidade: "Irati", uf: "" } },
    });
    expect(p.itens[0]?.categoria).toBe("revisar_sem_prova");
    expect(p.itens[0]?.motivo).toContain("UF vazia");
  });

  it("nota viva/emitida barra antes de consultar o CEP", () => {
    const p = um(contato({ id: "c1", cidade: "Irati", uf: "SC", cep: "89460-000" }), {
      notas: ["c1"],
      ceps: { c1: CEP_IRATI_PR },
    });
    expect(p.itens[0]).toMatchObject({ categoria: "barrado_nota", ufCorreta: null });
    expect(p.resumo.corrigiveis).toBe(0);
  });
});

describe("revisar_sem_prova — nome ou prova que não resolvem", () => {
  it("grafia desconhecida (majorvieira) vai para revisão", () => {
    const p = um(contato({ id: "c1", cidade: "majorvieira", uf: "SC" }));
    expect(p.itens[0]).toMatchObject({ categoria: "revisar_sem_prova", ufCorreta: null });
    expect(p.itens[0]?.motivo).toContain("não é município do IBGE");
  });
});

describe("quem precisa de CEP", () => {
  it("só homônimo com CEP e sem nota", () => {
    const contatos = [
      contato({ id: "a", cidade: "Irati", uf: "SC", cep: "89460-000" }),
      contato({ id: "b", cidade: "Irati", uf: "SC", cep: null }),
      contato({ id: "c", cidade: "Imbituva", uf: "SC", cep: "84400-000" }),
      contato({ id: "d", cidade: "Irati", uf: "SC", cep: "89460-000" }),
      contato({ id: "e", cidade: "Irati", uf: "SC", cep: "89460-000", is_anonymized: true }),
      contato({ id: "f", cidade: "Irati", uf: "SC", cep: "89460-000", is_merged_into: "x" }),
    ];
    const notas = new Set(["d"]);
    expect(contatosQuePrecisamDeCep(contatos, notas)).toEqual(["a"]);
    expect(precisaDeProvaCep(contatos[0]!, notas)).toBe(true);
    expect(precisaDeProvaCep(contatos[2]!, notas)).toBe(false);
  });

  it("nome único com UF vazia não gasta CEP: o nome prova", () => {
    const c = contato({ id: "a", cidade: "Canoinhas", uf: null, cep: "89460-000" });
    expect(precisaDeProvaCep(c, new Set())).toBe(false);
  });
});

describe("confirmação humana do homônimo (laço de revisão)", () => {
  const CONTATOS: ContatoParaCorrecaoUf[] = [
    contato({ id: "irati-sc", cidade: "Irati", uf: "SC", cep: "89460-000" }),
    contato({ id: "irati-pr", cidade: "Irati", uf: "PR", cep: null }),
    contato({ id: "imbituva", cidade: "Imbituva", uf: "SC" }),
  ];

  it("homônimo com a UF atual confirmada sai do plano e conta em confirmados", () => {
    const p = montarPlano(CONTATOS, {
      contatosComNota: new Set(),
      confirmacoes: new Map([["irati-sc", "SC"]]),
    });
    expect(p.itens.some((i) => i.contactId === "irati-sc")).toBe(false);
    expect(p.resumo.confirmados).toBe(1);
    expect(p.resumo.revisar_homonimo).toBe(1); // só o outro Irati (sem CEP) fica
    expect(p.resumo.corrigiveis).toBe(1); // Imbituva continua corrigível
  });

  it("confirmação obsoleta (UF mudou) não esconde o contato: volta para revisão", () => {
    const mudado = CONTATOS.map((c) => (c.id === "irati-sc" ? { ...c, uf: "PR", cep: null } : c));
    const p = montarPlano(mudado, {
      contatosComNota: new Set(),
      confirmacoes: new Map([["irati-sc", "SC"]]),
    });
    expect(p.resumo.confirmados).toBe(0);
    expect(p.itens.find((i) => i.contactId === "irati-sc")?.categoria).toBe("revisar_homonimo");
  });

  it("confirmação não vale para nome desconhecido nem para UF fora das possíveis", () => {
    const desconhecido = contato({ id: "x", cidade: "majorvieira", uf: "SC", cep: null });
    const p1 = montarPlano([desconhecido], {
      contatosComNota: new Set(),
      confirmacoes: new Map([["x", "SC"]]),
    });
    expect(p1.resumo.confirmados).toBe(0);
    expect(p1.itens[0]?.categoria).toBe("revisar_sem_prova");

    const p2 = montarPlano([contato({ id: "y", cidade: "Imbituva", uf: "SC" })], {
      contatosComNota: new Set(),
      confirmacoes: new Map([["y", "SC"]]),
    });
    expect(p2.resumo.confirmados).toBe(0);
    expect(p2.itens[0]?.categoria).toBe("corrigivel");
  });

  it("a confirmação volta para revisão se a cidade virar outro homônimo? (cidade mudou, some)", () => {
    const mudouCidade = contato({ id: "irati-sc", cidade: "Imbituva", uf: "SC", cep: null });
    const p = montarPlano([mudouCidade], {
      contatosComNota: new Set(),
      confirmacoes: new Map([["irati-sc", "SC"]]),
    });
    // Imbituva tem UF única (PR): com SC no cadastro, volta a ser corrigível e
    // a confirmação antiga não esconde o contato.
    expect(p.resumo.confirmados).toBe(0);
    expect(p.resumo.corrigiveis).toBe(1);
  });
});

describe("resumo, ordem e idempotência", () => {
  const contatos: ContatoParaCorrecaoUf[] = [
    contato({ id: "f", cidade: "Imbituva", uf: "SC" }),
    contato({ id: "e", cidade: "Irati", uf: "SC", cep: "89460-000" }),
    contato({ id: "d", cidade: "majorvieira", uf: "SC" }),
    contato({ id: "c", cidade: "Mafra", uf: "SC" }),
    contato({ id: "b", cidade: null, uf: "SC" }),
    contato({ id: "a", cidade: "Irati", uf: "SC", cep: "89460-000", is_anonymized: true }),
    contato({ id: "g", cidade: "Palmeira", uf: "SC", cep: null }),
  ];
  const opcoes = {
    notas: ["f"],
    ceps: { e: CEP_IRATI_PR },
  };

  it("as cinco categorias fecham a conta com os demais baldes", () => {
    const p = montar(contatos, opcoes);
    const { total, ...r } = p.resumo;
    expect(total).toBe(contatos.length);
    expect(
      r.corrigiveis +
        r.revisar_homonimo +
        r.revisar_sem_prova +
        r.barrados_nota +
        r.fora +
        r.ja_corretos +
        r.sem_cidade,
    ).toBe(total);
    expect(p.resumo).toMatchObject({
      corrigiveis: 1,
      revisar_homonimo: 1,
      revisar_sem_prova: 1,
      barrados_nota: 1,
      fora: 1,
      ja_corretos: 1,
      sem_cidade: 1,
    });
  });

  it("itens saem ordenados por id e sem ja_correto/sem_cidade", () => {
    const p = montar(contatos, opcoes);
    expect(p.itens.map((i) => i.contactId)).toEqual(["a", "d", "e", "f", "g"]);
    expect(new Set(p.itens.map((i) => i.categoria))).toEqual(
      new Set(["corrigivel", "revisar_homonimo", "revisar_sem_prova", "barrado_nota", "fora"]),
    );
  });

  it("duas rodadas com a mesma entrada devolvem o mesmo plano", () => {
    expect(montar(contatos, opcoes)).toEqual(montar(contatos, opcoes));
  });

  it("a ordem da entrada não muda o plano nem a string do hash", () => {
    const a = montar(contatos, opcoes);
    const b = montar([...contatos].reverse(), opcoes);
    expect(b).toEqual(a);
    expect(serializarItensCorrigiveis(b)).toBe(serializarItensCorrigiveis(a));
  });

  it("a string do hash carrega só os corrigíveis", () => {
    const p = montar(contatos, opcoes);
    const linhas = serializarItensCorrigiveis(p).split("\n");
    expect(linhas[0]).toBe("correcao-uf-v1");
    expect(linhas).toHaveLength(2); // cabeçalho + Irati (Imbituva está barrado por nota)
    expect(linhas[1]).toBe("e|SC|PR|cep_viacep|89460000");
  });

  it("mudar o alvo muda o hash; mudar um barrado não muda", () => {
    const base = montar(contatos, opcoes);
    const outroAlvo = montar(
      contatos.map((c) => (c.id === "e" ? { ...c, cidade: "Canoinhas" } : c)),
      opcoes,
    );
    expect(serializarItensCorrigiveis(outroAlvo)).not.toBe(serializarItensCorrigiveis(base));

    const outroBarrado = montar(
      contatos.map((c) => (c.id === "f" ? { ...c, cidade: "Canoinhas" } : c)),
      opcoes,
    );
    expect(serializarItensCorrigiveis(outroBarrado)).toBe(serializarItensCorrigiveis(base));
  });

  it("plano vazio tem a string canônica do cabeçalho", () => {
    expect(serializarItensCorrigiveis(montar([]))).toBe("correcao-uf-v1");
  });
});

describe("normalizadores", () => {
  it("UF vazia é null; espaço e caixa não contam", () => {
    expect(normalizarUf(" sc ")).toBe("SC");
    expect(normalizarUf("")).toBeNull();
    expect(normalizarUf(null)).toBeNull();
    expect(normalizarUf("X")).toBe("X");
  });

  it("nome do município ignora o estado depois da vírgula", () => {
    expect(nomeDoMunicipio("Irati, Paraná")).toBe("IRATI");
    expect(nomeDoMunicipio(null)).toBe("");
  });
});
