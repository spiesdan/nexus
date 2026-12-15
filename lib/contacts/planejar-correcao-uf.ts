/**
 * O PLANO DA CORREÇÃO DE UF — a mesma régua do ensaio a seco e da escrita.
 *
 * ─── O QUE ESTE MÓDULO DECIDE ──────────────────────────────────────────────
 *
 * O cadastro do contato guarda `cidade` como texto livre e `uf` como duas
 * letras. Quando a UF não bate com o município, a NF-e é rejeitada na
 * pré-validação; quando a UF está vazia, a emissão nem começa. A correção só
 * pode tocar `uf` — nunca cidade, CEP, logradouro, número ou bairro.
 *
 * A prova é uma de duas, nesta ordem:
 *   1. NOME ÚNICO: o nome do município existe em uma única UF no IBGE. Vale
 *      também para UF vazia (cadastro quebrado, não campo omitido de propósito).
 *   2. CEP: o ViaCEP devolve uma localidade que, normalizada, é igual à cidade
 *      do cadastro; a UF devolvida está entre as UFs possíveis do nome; e a UF
 *      atual é diferente. É a ÚNICA prova que separa homônimos reais como
 *      Irati/PR (4110706) e Irati/SC (4207858). Sem CEP, homônimo fica em
 *      revisão para sempre — e os dois são cidades legítimas.
 *
 * ─── O QUE NUNCA ACONTECE ──────────────────────────────────────────────────
 *
 * - Contato anonimizado ou mesclado fica fora, contado no relatório.
 * - Contato com NF-e viva/emitida (autorizada, cancelada ou em emissão) não é
 *   corrigido aqui. O plano o classifica como `barrado_nota`; a RPC de escrita
 *   repete a barreira no WHERE, para um planejador com bug não gravar.
 * - Homônimo sem prova de CEP não escolhe UF no chute.
 * - CEP de outra cidade ou com UF fora das possíveis não autoriza escrita.
 *
 * ─── POR QUE UMA FUNÇÃO PURA ───────────────────────────────────────────────
 *
 * O ensaio e a escrita chamam a MESMA função. A busca de CEP é impura (rede),
 * então entra como resultado já coletado; quem orquestra pergunta
 * `precisaDeProvaCep` e só busca o que importa. O plano é ordenado por
 * `contactId` e `serializarItensCorrigiveis` é estável: rodar duas vezes com a
 * mesma entrada devolve a mesma string, que a rota usa como hash do plano.
 */
import { normalizarCep } from "@/lib/brasil/cep";
import {
  municipioIbge,
  normalizarMunicipio,
  ufsPossiveisDoMunicipio,
} from "@/lib/fiscal/municipio-ibge";

export type CategoriaCorrecaoUf =
  "corrigivel" | "revisar_homonimo" | "revisar_sem_prova" | "barrado_nota" | "fora";

export type RegraCorrecaoUf = "nome_unico_ibge" | "cep_viacep";

export interface ContatoParaCorrecaoUf {
  id: string;
  cidade: string | null;
  uf: string | null;
  /** Só a presença importa aqui: sem CEP não há chamada ao provedor. */
  cep?: string | null;
  is_anonymized?: boolean | null;
  is_merged_into?: string | null;
}

/**
 * O que o provedor de CEP devolveu. O erro é dado, não exceção: o plano
 * classifica e o operador vê o motivo na tela.
 */
export type ProvaCep =
  | { estado: "ok"; cep: string; localidade: string; uf: string }
  | { estado: "ausente" }
  | { estado: "indisponivel" }
  | { estado: "nao_encontrado" };

export type ProvaCorrecaoUf =
  | {
      fonte: "ibge";
      cidade_crua: string;
      municipio: string;
      codigo_ibge: string;
      ufs_possiveis: string[];
    }
  | {
      fonte: "viacep";
      cidade_crua: string;
      cep: string;
      localidade: string;
      uf_confirmada: string;
      ufs_possiveis: string[];
    };

export interface ItemCorrecaoUf {
  contactId: string;
  categoria: CategoriaCorrecaoUf;
  cidade: string | null;
  ufAtual: string | null;
  /** O alvo da escrita. Preenchido também em `barrado_nota`, para o relatório. */
  ufCorreta: string | null;
  regra: RegraCorrecaoUf | null;
  prova: ProvaCorrecaoUf | null;
  motivo: string;
}

export interface ResumoPlanoCorrecaoUf {
  total: number;
  corrigiveis: number;
  revisar_homonimo: number;
  revisar_sem_prova: number;
  barrados_nota: number;
  fora: number;
  ja_corretos: number;
  sem_cidade: number;
  confirmados: number;
}

export interface PlanoCorrecaoUf {
  itens: ItemCorrecaoUf[];
  resumo: ResumoPlanoCorrecaoUf;
}

export interface OpcoesDoPlano {
  /**
   * Ids com NF-e viva ou emitida. A consulta que monta este conjunto é
   * responsabilidade da rota; aqui ele só barra.
   */
  contatosComNota: ReadonlySet<string>;
  /** Resultado do CEP por contato. Ausente = não consultado. */
  provasCep?: ReadonlyMap<string, ProvaCep>;
  /**
   * UF confirmada por humano para homônimo (`contact_uf_decisions` tipo
   * confirmacao, estado confirmada). A confirmação só vale enquanto a UF atual
   * do contato ainda for essa e o nome continuar homônimo; se a UF ou a cidade
   * mudou, ela fica obsoleta e o contato volta ao plano.
   */
  confirmacoes?: ReadonlyMap<string, string>;
}

/** " sc " → "SC"; vazio → null. Valor estranho ("X") é preservado para a trilha. */
export function normalizarUf(uf: string | null | undefined): string | null {
  const v = (uf ?? "").trim().toUpperCase();
  return v.length === 0 ? null : v;
}

/** A parte antes da vírgula, normalizada ("Irati, Paraná" → "IRATI"). */
export function nomeDoMunicipio(cidade: string | null | undefined): string {
  return normalizarMunicipio((cidade ?? "").split(",")[0] ?? "");
}

/**
 * Só homônimo precisa de CEP: nome único resolve pelo IBGE e nome desconhecido
 * não casa com localidade nenhuma. Contato barrado por nota não gasta chamada.
 */
export function precisaDeProvaCep(
  contato: ContatoParaCorrecaoUf,
  contatosComNota: ReadonlySet<string>,
): boolean {
  if (contato.is_anonymized || contato.is_merged_into) return false;
  if (contatosComNota.has(contato.id)) return false;
  if (!normalizarCep(contato.cep)) return false;
  const nome = nomeDoMunicipio(contato.cidade);
  if (!nome) return false;
  return ufsPossiveisDoMunicipio(contato.cidade).length > 1;
}

/** Os ids que a rota deve buscar no ViaCEP antes de montar o plano. */
export function contatosQuePrecisamDeCep(
  contatos: readonly ContatoParaCorrecaoUf[],
  contatosComNota: ReadonlySet<string>,
): string[] {
  return contatos
    .filter((c) => precisaDeProvaCep(c, contatosComNota))
    .map((c) => c.id)
    .sort();
}

function provaDeNome(
  cidadeCrua: string,
  municipio: { codigo: string; nome: string; uf: string },
  ufsPossiveis: string[],
): ProvaCorrecaoUf {
  return {
    fonte: "ibge",
    cidade_crua: cidadeCrua,
    municipio: municipio.nome,
    codigo_ibge: municipio.codigo,
    ufs_possiveis: ufsPossiveis,
  };
}

function provaDeCep(
  cidadeCrua: string,
  cep: ProvaCep & { estado: "ok" },
  ufsPossiveis: string[],
): ProvaCorrecaoUf {
  return {
    fonte: "viacep",
    cidade_crua: cidadeCrua,
    cep: cep.cep,
    localidade: cep.localidade,
    uf_confirmada: normalizarUf(cep.uf) ?? cep.uf,
    ufs_possiveis: ufsPossiveis,
  };
}

function item(
  contato: ContatoParaCorrecaoUf,
  categoria: CategoriaCorrecaoUf,
  dados: {
    ufAtual?: string | null;
    ufCorreta?: string | null;
    regra?: RegraCorrecaoUf | null;
    prova?: ProvaCorrecaoUf | null;
    motivo: string;
    esconderCidade?: boolean;
  },
): ItemCorrecaoUf {
  return {
    contactId: contato.id,
    categoria,
    cidade: dados.esconderCidade ? null : contato.cidade,
    ufAtual: dados.esconderCidade ? null : (dados.ufAtual ?? normalizarUf(contato.uf)),
    ufCorreta: dados.ufCorreta ?? null,
    regra: dados.regra ?? null,
    prova: dados.prova ?? null,
    motivo: dados.motivo,
  };
}

type ResultadoClassificacao = ItemCorrecaoUf | "ja_correto" | "sem_cidade" | "confirmado";

function classificarContato(
  contato: ContatoParaCorrecaoUf,
  temNota: boolean,
  provaCep: ProvaCep | undefined,
  ufConfirmada?: string,
): ResultadoClassificacao {
  // LGPD primeiro: anonimizado/mesclado nem entra na conta de corrigíveis.
  if (contato.is_anonymized) {
    return item(contato, "fora", {
      motivo: "Contato anonimizado — a correção não alcança dado apagado.",
      esconderCidade: true,
    });
  }
  if (contato.is_merged_into) {
    return item(contato, "fora", {
      motivo: "Contato mesclado — o cadastro vivo é o contato de destino.",
      esconderCidade: true,
    });
  }

  const cidadeCrua = (contato.cidade ?? "").trim();
  const nome = nomeDoMunicipio(cidadeCrua);
  if (!nome) return "sem_cidade";

  const ufAtual = normalizarUf(contato.uf);
  const ufsPossiveis = ufsPossiveisDoMunicipio(cidadeCrua);

  if (ufsPossiveis.length === 0) {
    return item(contato, "revisar_sem_prova", {
      ufAtual,
      motivo: `"${cidadeCrua}" não é município do IBGE — grafia errada vai para revisão manual.`,
    });
  }

  // Nome único: a UF é a única possível, com UF vazia ou errada.
  if (ufsPossiveis.length === 1) {
    const alvo = ufsPossiveis[0]!;
    if (ufAtual === alvo) return "ja_correto";

    const municipio = municipioIbge(cidadeCrua, alvo);
    if (!municipio) {
      return item(contato, "revisar_sem_prova", {
        ufAtual,
        motivo: `O IBGE conhece ${alvo}, mas não devolveu o município de "${cidadeCrua}".`,
      });
    }
    const prova = provaDeNome(cidadeCrua, municipio, ufsPossiveis);

    if (temNota) {
      return item(contato, "barrado_nota", {
        ufAtual,
        ufCorreta: alvo,
        regra: "nome_unico_ibge",
        prova,
        motivo: "Tem NF-e viva ou emitida; nota passada não se reescreve.",
      });
    }
    return item(contato, "corrigivel", {
      ufAtual,
      ufCorreta: alvo,
      regra: "nome_unico_ibge",
      prova,
      motivo:
        ufAtual === null
          ? `UF vazia; "${municipio.nome}" só existe em ${alvo}.`
          : `"${municipio.nome}" só existe em ${alvo}; a UF do cadastro está errada.`,
    });
  }

  // Confirmação humana: homônimo cuja UF atual é uma das possíveis e bate com
  // a UF confirmada. Se a UF (ou a cidade) mudou, a confirmação fica obsoleta
  // e o contato segue o fluxo normal — confirmação não é passe livre.
  if (
    ufConfirmada !== undefined &&
    ufAtual !== null &&
    normalizarUf(ufConfirmada) === ufAtual &&
    ufsPossiveis.includes(ufAtual)
  ) {
    return "confirmado";
  }

  // Homônimo: o nome sozinho não escolhe. A nota barra antes de gastar CEP.
  if (temNota) {
    return item(contato, "barrado_nota", {
      ufAtual,
      motivo: "Tem NF-e viva ou emitida; homônimo nem entra em ensaio de escrita.",
    });
  }

  if (!provaCep || provaCep.estado !== "ok") {
    const motivo =
      !provaCep || provaCep.estado === "ausente"
        ? `O nome existe em ${ufsPossiveis.join(", ")} e o contato não tem CEP para desempatar.`
        : provaCep.estado === "nao_encontrado"
          ? `O CEP do contato não foi encontrado; o nome existe em ${ufsPossiveis.join(", ")}.`
          : `O ViaCEP está indisponível; o nome existe em ${ufsPossiveis.join(", ")} e não há prova.`;
    return item(contato, "revisar_homonimo", { ufAtual, motivo });
  }

  if (normalizarMunicipio(provaCep.localidade) !== nome) {
    return item(contato, "revisar_sem_prova", {
      ufAtual,
      motivo: `O CEP aponta para "${provaCep.localidade}", não para "${cidadeCrua}".`,
    });
  }

  const ufDoCep = normalizarUf(provaCep.uf);
  if (!ufDoCep || !ufsPossiveis.includes(ufDoCep)) {
    return item(contato, "revisar_sem_prova", {
      ufAtual,
      motivo: `O CEP devolveu ${provaCep.uf || "UF vazia"}, fora das UFs possíveis (${ufsPossiveis.join(", ")}).`,
    });
  }

  if (ufAtual === ufDoCep) {
    return "ja_correto";
  }

  return item(contato, "corrigivel", {
    ufAtual,
    ufCorreta: ufDoCep,
    regra: "cep_viacep",
    prova: provaDeCep(cidadeCrua, provaCep, ufsPossiveis),
    motivo: `O CEP ${provaCep.cep} confirma ${provaCep.localidade}/${ufDoCep}.`,
  });
}

/**
 * O plano completo. Determinístico: a saída não depende da ordem da entrada
 * (os itens são ordenados por id) e não escreve nada.
 */
export function montarPlano(
  contatos: readonly ContatoParaCorrecaoUf[],
  opcoes: OpcoesDoPlano,
): PlanoCorrecaoUf {
  const itens: ItemCorrecaoUf[] = [];
  const resumo: ResumoPlanoCorrecaoUf = {
    total: contatos.length,
    corrigiveis: 0,
    revisar_homonimo: 0,
    revisar_sem_prova: 0,
    barrados_nota: 0,
    fora: 0,
    ja_corretos: 0,
    sem_cidade: 0,
    confirmados: 0,
  };

  for (const contato of contatos) {
    const resultado = classificarContato(
      contato,
      opcoes.contatosComNota.has(contato.id),
      opcoes.provasCep?.get(contato.id),
      opcoes.confirmacoes?.get(contato.id),
    );
    if (resultado === "ja_correto") {
      resumo.ja_corretos += 1;
      continue;
    }
    if (resultado === "sem_cidade") {
      resumo.sem_cidade += 1;
      continue;
    }
    if (resultado === "confirmado") {
      resumo.confirmados += 1;
      continue;
    }

    itens.push(resultado);
    if (resultado.categoria === "corrigivel") resumo.corrigiveis += 1;
    else if (resultado.categoria === "revisar_homonimo") resumo.revisar_homonimo += 1;
    else if (resultado.categoria === "revisar_sem_prova") resumo.revisar_sem_prova += 1;
    else if (resultado.categoria === "barrado_nota") resumo.barrados_nota += 1;
    else resumo.fora += 1;
  }

  itens.sort((a, b) => a.contactId.localeCompare(b.contactId));
  return { itens, resumo };
}

export function itensCorrigiveis(plano: PlanoCorrecaoUf): ItemCorrecaoUf[] {
  return plano.itens.filter((i) => i.categoria === "corrigivel");
}

/**
 * String canônica do que será escrito. A rota aplica SHA-256 nela; o ensaio e o
 * clique do gerente precisam produzir a mesma string, senão a execução recusa
 * com 409 em vez de gravar um plano que ninguém revisou.
 */
export function serializarItensCorrigiveis(plano: PlanoCorrecaoUf): string {
  const linhas = itensCorrigiveis(plano).map((i) => {
    const prova = i.prova?.fonte === "viacep" ? i.prova.cep : "";
    return [i.contactId, i.ufAtual ?? "", i.ufCorreta ?? "", i.regra ?? "", prova].join("|");
  });
  return ["correcao-uf-v1", ...linhas].join("\n");
}
