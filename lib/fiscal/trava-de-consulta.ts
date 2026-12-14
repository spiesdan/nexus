/**
 * A TRAVA "RELER ANTES DE AGIR" — o que impede transmitir sobre estado velho.
 *
 * O `lib/fiscal/consulta.ts` (do #1204) sabe perguntar ao provedor em que
 * situação está a nota; este módulo decide o que fazer com a resposta. Sem
 * essa decisão a consulta é só um número: a linha `invoices` pode estar velha
 * (uma autorização chegou depois do último drain, um cancelamento saiu por
 * outra via) e transmitir em cima disso é o erro que não se desfaz — NF-e
 * duplicada, CC-e sobre nota cancelada, cancelamento de documento que o fisco
 * já encerrou.
 *
 * ─── AS REGRAS, E DE ONDE ELAS VÊM ─────────────────────────────────────────
 *
 * O `cStat` da CONSULTA descreve o documento (não um evento):
 *   100/150  autorizada (150 = autorizada fora de prazo)
 *   101/135  cancelada (135 é o evento de cancelamento homologado)
 *   110/301/302  denegada — a SEFAZ recusou a numeração; o documento não vale
 *   217      não consta na base da SEFAZ (nunca chegou lá, ou base limpa)
 *
 * A decisão por ação tem uma exceção que NÃO é simetria de tabela, e sim o
 * que o ato significa:
 *
 * - **Cancelar** nota que o provedor já mostra cancelada (101/135) não
 *   transmite de novo (a SEFAZ recusaria como duplicidade): o app só alinha o
 *   status local. Sem isso a nota ficaria "autorizada" para sempre no app,
 *   sem próximo passo para quem opera.
 *
 * **Cancelar** nota que o provedor NÃO reconhece (217) é RECUSA, não fechamento
 * local. `invoices` não guarda o ambiente da nota (produção x homologação), e
 * uma consulta feita no ambiente errado devolve 217 para um documento vivo:
 * marcar cancelado ali seria pior que não agir. A recusa diz o conflito e pede
 * que se confira o ambiente da instalação.
 *
 * Qualquer outro cStat, e qualquer leitura que não devolveu resposta legível,
 * RECUSA — e a recusa diz o cStat e o motivo, nunca "erro interno".
 *
 * ─── ONDE ESTA FUNÇÃO NÃO ENTRA ────────────────────────────────────────────
 *
 * Sem configuração fiscal de verdade (`motivoDeNaoTransmitir`) nada é
 * transmitido, então nada precisa ser relido: quem chama só consulta quando
 * existe emissor real. Nota sem chave válida também não tem o que consultar —
 * ela nunca chegou ao fisco.
 */

import { cstatNumerico } from "./cstat";
import { caminhoDoCertificadoNoSidecar } from "./certificado";
import { consultarNotaNaSefaz, chaveLimpa, type ResultadoConsulta } from "./consulta";
import type { ContextoEntrada } from "./entrada";
import type { ContextoSped } from "./sped-payload";

export type AcaoQueExigeLeitura = "reemitir" | "cancelar" | "carta_correcao";

export type CodigoDaTrava = "fiscal_situacao_divergente" | "upstream_unavailable";

export type DecisaoDaTrava =
  /** A situação no provedor permite a ação. */
  | { decisao: "seguir" }
  /** Nada é transmitido: a resposta leva a mensagem e o código próprios. */
  | { decisao: "recusar"; codigo: CodigoDaTrava; status: 409 | 502; mensagem: string }
  /** Só o cancelamento: o fisco já cancelou; alinhar o banco sem transmitir. */
  | { decisao: "concluir_local"; motivo: string };

/** 100 autorizada, 150 autorizada fora de prazo. */
const AUTORIZADA = new Set(["100", "150"]);
/** 101 cancelada; 135 é o evento de cancelamento homologado. */
const CANCELADA = new Set(["101", "135"]);
/** 110/301/302: numeração denegada — o documento não produz efeito. */
const DENEGADA = new Set(["110", "301", "302"]);
const NAO_CONSTA = "217";

function recusar(
  codigo: CodigoDaTrava,
  status: 409 | 502,
  mensagem: string,
): DecisaoDaTrava {
  return { decisao: "recusar", codigo, status, mensagem };
}

const NOME_DA_ACAO: Record<AcaoQueExigeLeitura, string> = {
  reemitir: "reemitir",
  cancelar: "cancelar",
  carta_correcao: "enviar a carta de correção",
};

/**
 * Decide, a partir da leitura, se a ação pode ir ao provedor.
 *
 * Função PURA: recebe o resultado da consulta e devolve a decisão. É o que
 * permite provar a regra sem SEFAZ, sem certificado e sem banco.
 */
export function decidirPelaSituacao(
  acao: AcaoQueExigeLeitura,
  leitura: ResultadoConsulta,
): DecisaoDaTrava {
  if (!leitura.ok) {
    return recusar(
      "upstream_unavailable",
      502,
      `Não foi possível reler a nota no provedor antes de ${NOME_DA_ACAO[acao]} — nada foi transmitido. ` +
        (leitura.erro ?? "Sem resposta legível da SEFAZ."),
    );
  }

  const cstat = cstatNumerico(leitura.cstat);
  const detalhe = leitura.cstat
    ? `cStat ${leitura.cstat}${leitura.xmotivo ? `: ${leitura.xmotivo}` : ""}`
    : (leitura.xmotivo ?? "sem motivo informado");

  if (!cstat) {
    return recusar(
      "fiscal_situacao_divergente",
      409,
      `O provedor respondeu sem cStat reconhecível (${detalhe}). Nada foi transmitido.`,
    );
  }

  if (acao === "reemitir") {
    if (AUTORIZADA.has(cstat)) {
      return recusar(
        "fiscal_situacao_divergente",
        409,
        `A nota consta AUTORIZADA no provedor (${detalhe}), então ela NÃO será reenviada: ` +
          "reenviar emitiria uma segunda NF-e para o mesmo número. Confira a nota no portal do " +
          "provedor ou fale com quem administra a instalação fiscal.",
      );
    }
    if (CANCELADA.has(cstat)) {
      return recusar(
        "fiscal_situacao_divergente",
        409,
        `A nota consta CANCELADA no provedor (${detalhe}), então ela NÃO será reenviada: ` +
          "o documento já foi encerrado no fisco. Confira a nota no portal do provedor ou fale " +
          "com quem administra a instalação fiscal.",
      );
    }
    if (DENEGADA.has(cstat)) {
      return recusar(
        "fiscal_situacao_divergente",
        409,
        `A nota consta DENEGADA no provedor (${detalhe}), então ela NÃO será reenviada: ` +
          "a numeração não pode ser reaproveitada. Confira a nota no portal do provedor ou fale " +
          "com quem administra a instalação fiscal.",
      );
    }
    if (cstat === NAO_CONSTA) {
      // O caso normal do retry: a tentativa anterior não virou documento.
      return { decisao: "seguir" };
    }
    return recusar(
      "fiscal_situacao_divergente",
      409,
      `O provedor não confirma a nota como reemissível (${detalhe}). Nada foi enfileirado.`,
    );
  }

  if (AUTORIZADA.has(cstat)) return { decisao: "seguir" };

  if (acao === "cancelar") {
    if (CANCELADA.has(cstat)) {
      return {
        decisao: "concluir_local",
        motivo: `Nota já consta cancelada no provedor (${detalhe}): status local alinhado sem transmitir de novo.`,
      };
    }
    if (cstat === NAO_CONSTA) {
      // NÃO fecha local: `invoices` não guarda o ambiente da nota, e uma
      // consulta no ambiente errado devolve 217 para um documento vivo.
      return recusar(
        "fiscal_situacao_divergente",
        409,
        `O app tem esta nota como AUTORIZADA, mas o provedor não a reconhece (${detalhe}). ` +
          "Nada foi transmitido e nada foi cancelado aqui. Confira o ambiente fiscal da " +
          "instalação (produção ou homologação) e tente de novo.",
      );
    }
    if (DENEGADA.has(cstat)) {
      return recusar(
        "fiscal_situacao_divergente",
        409,
        `A nota consta DENEGADA no provedor (${detalhe}); cancelamento não se aplica a documento denegado. ` +
          "Nada foi transmitido.",
      );
    }
    return recusar(
      "fiscal_situacao_divergente",
      409,
      `O provedor não confirma a nota como cancelável (${detalhe}). Nada foi transmitido.`,
    );
  }

  // carta_correcao
  if (CANCELADA.has(cstat)) {
    return recusar(
      "fiscal_situacao_divergente",
      409,
      `A nota consta CANCELADA no provedor (${detalhe}): não há o que corrigir. Nada foi transmitido.`,
    );
  }
  if (cstat === NAO_CONSTA) {
    return recusar(
      "fiscal_situacao_divergente",
      409,
      `O provedor não reconhece esta chave (${detalhe}); a carta de correção seria rejeitada. ` +
        "Nada foi transmitido.",
    );
  }
  if (DENEGADA.has(cstat)) {
    return recusar(
      "fiscal_situacao_divergente",
      409,
      `A nota consta DENEGADA no provedor (${detalhe}): carta de correção exige nota autorizada. ` +
        "Nada foi transmitido.",
    );
  }
  return recusar(
    "fiscal_situacao_divergente",
    409,
    `O provedor não confirma a nota como autorizada (${detalhe}); a carta de correção seria rejeitada. ` +
      "Nada foi transmitido.",
  );
}

/**
 * O mesmo contexto que a emissão usa, no formato da consulta.
 *
 * Existe porque `ContextoSped` fala "emitente" e `ContextoEntrada` fala o
 * contrato do sidecar; converter à mão em cada rota já duplicou a regra do
 * caminho do certificado uma vez, e o sintoma foi "arquivo não legível".
 */
export function contextoDaEntrada(ctx: ContextoSped): ContextoEntrada {
  return {
    ambiente: ctx.emitente.ambiente,
    cnpj: (ctx.emitente.emitente_documento ?? "").replace(/\D/g, ""),
    razao: ctx.emitente.razao_social ?? ctx.emitente.emitente_documento ?? "",
    ie: ctx.emitente.ie ?? "",
    uf: (ctx.emitente.uf ?? "").trim().toUpperCase(),
    certificadoPath: ctx.emitente.certificado_path ?? "",
    caminhoDoCertificado: caminhoDoCertificadoNoSidecar(ctx.orgId),
    senhaCertificado: ctx.senhaCertificado ?? "",
  };
}

/**
 * Relê a nota e devolve a decisão. Nunca lança.
 *
 * `permitirRetry: false` de propósito: este é o caminho do USUÁRIO (clique de
 * cancelar, de reenviar, de carta). Sem resposta legível, a resposta certa é
 * recusar com o motivo e deixar a pessoa decidir — repetir a pergunta à SEFAZ
 * gasta o prazo e pode virar consumo indevido.
 */
export async function relerNotaAntesDeAgir(
  ctx: ContextoSped,
  chave: string | null | undefined,
  acao: AcaoQueExigeLeitura,
): Promise<DecisaoDaTrava> {
  const leitura = await consultarNotaNaSefaz(contextoDaEntrada(ctx), chave, {
    permitirRetry: false,
  });
  return decidirPelaSituacao(acao, leitura);
}

/** Tem chave de 44 dígitos? Sem ela não há o que consultar no provedor. */
export function temChaveParaConsultar(chave: string | null | undefined): boolean {
  return chaveLimpa(chave) !== null;
}
