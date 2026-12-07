/**
 * O PROVEDOR SPED-NFE — cliente HTTP do sidecar (`fiscal/sidecar/`).
 *
 * Fala com o serviço na rede privada (FISCAL_SIDECAR_URL + secret). Erro de
 * rede, timeout ou resposta fora do contrato vira `erro` — nunca exceção
 * estourada na rota, e nunca "autorizada" presumida.
 */

import type { ExtrasFiscais } from "@/lib/schemas/fiscal";
import { logger } from "@/lib/logger";
import type { ResultadoDeEmissao } from "./provedor";
import { montarPayloadSped, type EmitenteSped, type ItemSped } from "./sped-payload";

/**
 * Rejeições que NÃO são "tente de novo": são cadastro, e a tela precisa dizer
 * qual campo abrir. Sem isto a pessoa lê "232" e não sabe o que fazer.
 *
 * A 232 é a mais traiçoeira: o cliente foi cadastrado sem IE, mas o CNPJ tem
 * inscrição ativa na UF — a SEFAZ cruza os dois e recusa. Medido em
 * 05/11/2026 com a OUT SERVICE (PR): a nota só saiu depois de preencher a IE
 * no cadastro do contato.
 */
const DICA_DA_REJEICAO: Record<string, string> = {
  SEFAZ_232:
    " O CNPJ do cliente tem Inscrição Estadual ativa na UF de destino — preencha a IE no cadastro do contato e emita de novo.",
};

function dicaDaRejeicao(codigo: string | undefined): string {
  return (codigo && DICA_DA_REJEICAO[codigo]) || "";
}

export interface EntradaSpedNfe {
  emitente: EmitenteSped;
  /** Só para montar o caminho do certificado no formato que o sidecar exige. */
  organizationId: string;
  senhaCertificado: string;
  pedido: {
    numero: number;
    nome: string;
    documento: string | null;
    /** IE do destinatário (cadastro) + `indIEDest` do leiaute. */
    ie?: string | null;
    indicador_ie?: string | null;
    frete_cents: number;
  };
  itens: ItemSped[];
  /** Grupos da emissão gravados na nota (0257); null/ausente = sem extras. */
  extras?: ExtrasFiscais | null;
  /** Competência/emissão (`YYYY-MM-DD`) para a guarda de 2027. */
  dataCompetencia?: string;
  /** Organização já tem RTC/cAtivSN? Até o código da contadora, false. */
  rtcConfigurado?: boolean;
}

export async function emitirViaSpedNfe(entrada: EntradaSpedNfe): Promise<ResultadoDeEmissao> {
  const montado = montarPayloadSped(
    entrada.emitente,
    entrada.senhaCertificado,
    entrada.organizationId,
    entrada.pedido,
    entrada.itens,
    entrada.extras,
    { dataCompetencia: entrada.dataCompetencia, rtcConfigurado: entrada.rtcConfigurado },
  );
  if (!montado.ok) {
    return { status: "erro", erro: `Falta ${montado.falta}.`, numero: null, chave_acesso: null, xml: null };
  }

  const avisoIbsCbs = montado.payload.config.ibscbs_aviso;
  if (typeof avisoIbsCbs === "string" && avisoIbsCbs.length > 0) {
    logger.warn("fiscal: nota sem grupo IBSCBS (competência 2027 sem RTC)", {
      organization_id: entrada.organizationId,
      numero: entrada.pedido.numero,
      aviso: avisoIbsCbs,
    });
  }

  const base = process.env.FISCAL_SIDECAR_URL?.trim();
  const segredo = process.env.FISCAL_SIDECAR_SECRET?.trim();
  if (!base || !segredo) {
    return {
      status: "erro",
      erro: "Sidecar fiscal fora do ar (FISCAL_SIDECAR_URL/SECRET ausentes).",
      numero: null,
      chave_acesso: null,
      xml: null,
    };
  }

  const controle = new AbortController();
  const limite = setTimeout(() => controle.abort(), 120000);
  try {
    const res = await fetch(`${base.replace(/\/$/, "")}/emitir`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Fiscal-Secret": segredo },
      body: JSON.stringify(montado.payload),
      signal: controle.signal,
    });
    const corpo = (await res.json().catch(() => null)) as {
      ok: boolean;
      chave?: string;
      protocolo?: string;
      numero?: number;
      serie?: string;
      xml?: string;
      cstat?: string;
      xmotivo?: string;
      codigo?: string;
      mensagem?: string;
    } | null;
    if (!corpo) {
      return { status: "erro", erro: "Sidecar respondeu fora do contrato (não-JSON).", numero: null, chave_acesso: null, xml: null };
    }
    if (corpo.ok) {
      return {
        status: "autorizada",
        erro: null,
        numero: corpo.numero ?? null,
        chave_acesso: corpo.chave ?? null,
        xml: corpo.xml ?? null,
        protocolo: corpo.protocolo ?? null,
        sefaz_cstat: corpo.cstat ?? null,
        sefaz_xmotivo: corpo.xmotivo ?? null,
      };
    }
    return {
      status: "erro",
      erro: `SEFAZ/sidecar [${corpo.codigo ?? "?"}]: ${corpo.mensagem ?? "sem motivo"}${dicaDaRejeicao(corpo.codigo)}`,
      numero: null,
      chave_acesso: null,
      xml: null,
      sefaz_cstat: corpo.codigo ?? null,
      sefaz_xmotivo: corpo.mensagem ?? null,
    };
  } catch (e) {
    const msg = e instanceof Error && e.name === "AbortError" ? "tempo esgotado (120s)" : "inalcançável";
    return { status: "erro", erro: `Sidecar fiscal ${msg}.`, numero: null, chave_acesso: null, xml: null };
  } finally {
    clearTimeout(limite);
  }
}
