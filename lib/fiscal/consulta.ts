/**
 * CONSULTAR A NOTA NA SEFAZ — a leitura que impede a escrita às cegas.
 *
 * Antes de corrigir, cancelar ou mandar CC-e, o servidor relê a nota no
 * provedor e compara com o estado que a proposta guardou. Sem esta consulta a
 * trava "mudou, aborta" seria teatro: a linha `invoices` pode estar velha
 * (uma autorização chegou depois do último drain, um cancelamento saiu por
 * outra via), e transmitir sobre estado velho é o erro que não se desfaz.
 *
 * O sidecar (`POST /consultar`) consulta pela chave e devolve só
 * `cStat`/`xMotivo`/`nProt`; o XML completo não atravessa. Resposta negativa
 * da SEFAZ (217 "não consta", 101 "cancelada") é um RESULTADO, não uma falha:
 * `ok: true` com o `cstat` — quem executa é que decide se aquele estado
 * permite a ação. `ok: false` significa que não houve resposta legível.
 */

import type { ContextoEntrada } from "@/lib/fiscal/entrada";

import { chamarSidecar, envelopeDoSidecar } from "./sidecar";

export interface ResultadoConsulta {
  ok: boolean;
  erro: string | null;
  chave: string;
  /** cStat da SEFAZ (100 autorizada, 101 cancelada, 217 não consta...). */
  cstat: string | null;
  xmotivo: string | null;
  /** nProt de autorização — o que o cancelamento exige. */
  protocolo: string | null;
}

const CHAVE = /^\d{44}$/;

/** Só os 44 dígitos: máscara, espaço ou colchete não viram consulta. */
export function chaveLimpa(chave: string | null | undefined): string | null {
  if (typeof chave !== "string") return null;
  const limpa = chave.replace(/\D/g, "");
  return CHAVE.test(limpa) ? limpa : null;
}

/**
 * Relê a situação da nota na SEFAZ. Nunca lança.
 *
 * `ctx` é o mesmo contexto da emissão porque é o mesmo certificado e o mesmo
 * emitente: consultar exige assinatura, não é leitura pública.
 */
export async function consultarNotaNaSefaz(
  ctx: Pick<
    ContextoEntrada,
    "ambiente" | "cnpj" | "razao" | "ie" | "uf" | "certificadoPath" | "senhaCertificado"
  > & { caminhoDoCertificado?: string | null },
  chave: string | null | undefined,
): Promise<ResultadoConsulta> {
  const limpa = chaveLimpa(chave);
  if (!limpa) {
    return {
      ok: false,
      erro: "Chave de acesso inválida (44 dígitos).",
      chave: typeof chave === "string" ? chave : "",
      cstat: null,
      xmotivo: null,
      protocolo: null,
    };
  }

  const corpo = await chamarSidecar<{
    ok?: boolean;
    cstat?: string | null;
    xmotivo?: string | null;
    protocolo?: string | null;
    chave?: string;
    codigo?: string;
    mensagem?: string;
  }>("/consultar", { ...envelopeDoSidecar(ctx), chave: limpa }, 60000);

  if (!corpo) {
    return {
      ok: false,
      erro: "Sidecar fiscal inalcançável ou fora do contrato.",
      chave: limpa,
      cstat: null,
      xmotivo: null,
      protocolo: null,
    };
  }

  if (corpo.ok !== true) {
    // Erro do sidecar já vem sanitizado (`codigo`/`mensagem`); não repassamos
    // payload, stack nem caminho de certificado.
    return {
      ok: false,
      erro: `SEFAZ/sidecar [${corpo.codigo ?? "?"}]: ${corpo.mensagem ?? "sem motivo"}`,
      chave: limpa,
      cstat: corpo.cstat ?? null,
      xmotivo: null,
      protocolo: null,
    };
  }

  return {
    ok: true,
    erro: null,
    chave: limpa,
    cstat: corpo.cstat ?? null,
    xmotivo: corpo.xmotivo ?? null,
    protocolo: corpo.protocolo ?? null,
  };
}
