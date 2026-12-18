/**
 * RTC/IBS-CBS — tipos, referências oficiais e utilidades da tela.
 *
 * O contrato mora no servidor (S3-A): aqui só espelhamos o que a tela recebe
 * e envia, sem inventar valor fiscal. As referências de partilha são as do
 * Anexo I 2027–2028 (Res. CGSN 196/2026), as únicas confirmadas para a tela;
 * os demais anexos ficam para digitação manual com aviso.
 */
import { CATIVSN_CONHECIDOS } from "@/lib/fiscal/rtc";
import {
  competenciaDoMes,
  normalizarCompetencia,
  partilhaDeReferencia,
} from "@/lib/fiscal/rtc-aliquotas";
import type { ConfigFiscalSalva } from "@/lib/schemas/fiscal";
import { ApiError } from "@/lib/api/types";

export type RtcModo = "simples" | "regular";
export type RtcModoForm = "" | RtcModo;

/** O que o formulário edita como texto; o parse é no envio. */
export interface RtcConfigForm {
  modo: RtcModoForm;
  cativsn: string;
  cst: string;
  cclassTrib: string;
  pIbsUf: string;
  pIbsMun: string;
  pCbs: string;
}

export const RTC_CONFIG_VAZIA: RtcConfigForm = {
  modo: "",
  cativsn: "",
  cst: "",
  cclassTrib: "",
  pIbsUf: "",
  pIbsMun: "",
  pCbs: "",
};

function textoDeNumero(v: number | string | null | undefined): string {
  if (v === null || v === undefined) return "";
  return String(v);
}

export function rtcConfigDeInicial(config: ConfigFiscalSalva | null): RtcConfigForm {
  if (!config) return { ...RTC_CONFIG_VAZIA };
  return {
    modo: config.rtc_modo === "simples" || config.rtc_modo === "regular" ? config.rtc_modo : "",
    cativsn: config.rtc_cativsn ?? "",
    cst: config.rtc_cst ?? "",
    cclassTrib: config.rtc_cclass_trib ?? "",
    pIbsUf: textoDeNumero(config.rtc_p_ibs_uf),
    pIbsMun: textoDeNumero(config.rtc_p_ibs_mun),
    pCbs: textoDeNumero(config.rtc_p_cbs),
  };
}

export interface PendenciaRtc {
  campo: string;
  motivo: string;
}

export interface ProdutoPendenteRtc {
  id: string;
  codigo: string;
  nome: string;
  ncm: string | null;
  cst_efetivo: string | null;
  cclass_trib_efetivo: string | null;
  cativsn_efetivo: string | null;
  classificacao_ncm?: { cst: string; cclassTrib: string; reducao: number | null } | null;
  pendencias: PendenciaRtc[];
}

/** Resposta de GET /api/v1/fiscal-rtc/prontidao. */
export interface ProntidaoRtc {
  ok: boolean;
  competencia_alvo: string;
  rtc_configurado: boolean;
  modo: RtcModo | null;
  pendencias_org: PendenciaRtc[];
  aliquota: {
    competencia: string;
    necessaria: boolean;
    presente: boolean;
    p_ibs_sn: number | null;
    p_cbs_sn: number | null;
  };
  produtos_ativos: number;
  produtos_pendentes: ProdutoPendenteRtc[];
  avisos?: Array<{
    produto_id: string;
    codigo: string;
    nome: string;
    ncm: string | null;
    mensagem: string;
  }>;
}

/** Linha de fiscal_rtc_aliquotas_sn devolvida pelo GET/PUT. */
export interface LinhaAliquotaRtc {
  competencia: string;
  aliquota_das: number | string;
  anexo: number | null;
  faixa: number | null;
  p_ibs_partilha: number | string;
  p_cbs_partilha: number | string;
  p_ibs_sn: number | string;
  p_cbs_sn: number | string;
  memoria_calculo: string;
  fonte: "manual" | "rfb";
  observacao: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

/**
 * A única partilha confirmada para a tela (Anexo I, 2027–2028) vem do
 * domínio (`lib/fiscal/rtc-aliquotas.ts`): aqui só se adapta o formato do
 * helper para a tela. Não há valor de outros anexos: não confirmado = digitado
 * pela contadora, com aviso.
 */
export function partilhaOficialAnexoI(
  anexo: number | string | null | undefined,
  faixa: number | string | null | undefined,
): { pIbs: number; pCbs: number } | null {
  const a = typeof anexo === "string" ? Number(anexo) : anexo;
  const f = typeof faixa === "string" ? Number(faixa) : faixa;
  const ref = partilhaDeReferencia(a, f);
  return ref ? { pIbs: ref.pIbsPartilha, pCbs: ref.pCbsPartilha } : null;
}

/**
 * Códigos de cAtivSN oferecidos na tela: mercadoria (01 a 04) e não tributável
 * (90). Os de serviço não aparecem em opção, rótulo ou ajuda.
 */
export const CATIVSN_NA_TELA = ["01", "02", "03", "04", "90"] as const;

export function opcoesCativsn(): Array<{ valor: string; rotulo: string }> {
  return CATIVSN_NA_TELA.filter((codigo) => codigo in CATIVSN_CONHECIDOS).map((codigo) => ({
    valor: codigo,
    rotulo: `${codigo} — ${CATIVSN_CONHECIDOS[codigo]}`,
  }));
}

export const ROTULO_MODO: Record<RtcModoForm, string> = {
  "": "Não configurado",
  simples: "Simples Nacional no DAS",
  regular: "Regime regular",
};

/**
 * Aviso obrigatório do 90: não combina com 000001 (VSN-023) e, enquanto a
 * contadora não definir a lista de cClassTrib não tributável compatível, não
 * há nenhuma combinação liberada — o servidor recusa 90 fail-closed.
 */
export function conflitoCativsn90(
  cativsn: string | null | undefined,
  _cclassTrib?: string | null | undefined,
): boolean {
  return String(cativsn ?? "").trim() === "90";
}

export const MENSAGEM_CATIVSN_90 =
  "cAtivSN 90 é para operação não tributável e não combina com cClassTrib 000001 (VSN-023). " +
  "Depende de um cClassTrib não tributável compatível definido pela contadora; " +
  "enquanto a lista compatível não vier, 90 não está liberado em nenhuma combinação.";

/** Número em texto livre (vírgula ou ponto) — vazio/lixo = null. */
export function numeroDoTexto(texto: string): number | null {
  const limpo = texto.replace(/\s/g, "").replace(",", ".");
  if (limpo === "") return null;
  if (!/^-?\d+(\.\d+)?$/.test(limpo)) return null;
  const n = Number(limpo);
  return Number.isFinite(n) ? n : null;
}

function textoDeNumeroFlexivel(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : null;
  if (typeof v === "string") return v;
  return null;
}

/** O mais específico dos erros de API: mensagem + fieldErrors, em pt-BR. */
export function textoDoErroApi(e: unknown): string {
  if (e instanceof ApiError) {
    const partes: string[] = [];
    if (e.message && e.message !== e.code) partes.push(e.message);
    else partes.push(e.code);
    const fieldErrors = e.details?.fieldErrors;
    if (fieldErrors && typeof fieldErrors === "object") {
      for (const [campo, mensagens] of Object.entries(fieldErrors as Record<string, unknown>)) {
        const lista = Array.isArray(mensagens)
          ? mensagens.filter((m): m is string => typeof m === "string")
          : typeof mensagens === "string"
            ? [mensagens]
            : [];
        if (lista.length > 0) partes.push(`${campo}: ${lista.join(" ")}`);
      }
    }
    // 422 do PUT /fiscal-settings pode trazer a prontidão completa em
    // `details.prontidao` (produtos pendentes e alíquota não aparecem em
    // fieldErrors): mostra o que falta sem esconder atrás da mensagem genérica.
    const prontidao = e.details?.prontidao;
    if (prontidao && typeof prontidao === "object") {
      const p = prontidao as Partial<ProntidaoRtc>;
      for (const produto of p.produtos_pendentes ?? []) {
        const nome = produto.nome || produto.codigo || "Produto";
        const codigo = produto.codigo && produto.nome ? ` (${produto.codigo})` : "";
        const motivos = (produto.pendencias ?? [])
          .map((item) => item.motivo)
          .filter(Boolean);
        if (motivos.length > 0) partes.push(`${nome}${codigo}: ${motivos.join(" ")}`);
      }
      for (const pendencia of p.pendencias_org ?? []) {
        if (pendencia.motivo && !partes.includes(pendencia.motivo)) {
          partes.push(pendencia.motivo);
        }
      }
    }
    return partes.join(" · ");
  }
  if (e instanceof Error && e.message) return e.message;
  return "Não foi possível concluir a ação.";
}

/**
 * O que bloqueia o botão ATIVAR RTC segundo a prontidão do servidor.
 *
 * `aliquota.necessaria` fica verdadeiro no modo simples; no regular a linha
 * mensal não é exigida.
 */
export function bloqueiosDaProntidao(p: ProntidaoRtc | null): {
  podeAtivar: boolean;
  org: PendenciaRtc[];
  produtos: ProdutoPendenteRtc[];
  faltaAliquota: boolean;
} {
  if (!p) return { podeAtivar: false, org: [], produtos: [], faltaAliquota: false };
  // O modo ainda não salvo não é pendência para ativar: a ativação é o próprio
  // ato de salvar o modo. A alíquota tem linha própria na checklist (para não
  // duplicar o motivo que o servidor também devolve em pendencias_org).
  const org = p.pendencias_org.filter((item) => {
    const campo = item.campo.trim().toLowerCase();
    return campo !== "modo" && campo !== "rtc_modo" && campo !== "aliquota";
  });
  const faltaAliquota = Boolean(p.aliquota?.necessaria && !p.aliquota?.presente);
  const produtos = p.produtos_pendentes ?? [];
  return {
    podeAtivar: org.length === 0 && !faltaAliquota && produtos.length === 0,
    org,
    produtos,
    faltaAliquota,
  };
}

/** Próximo passo para abrir a ficha do produto pendente no catálogo. */
export function hrefDoProdutoPendente(p: { codigo?: string | null; nome?: string | null }): string {
  const busca = (p.codigo || p.nome || "").trim();
  return `/app/products${busca ? `?busca=${encodeURIComponent(busca)}` : ""}`;
}

export function competenciaInicial(prontidao: ProntidaoRtc | null): string {
  const alvo = prontidao?.competencia_alvo;
  if (alvo && /^\d{4}-\d{2}/.test(alvo)) return alvo.slice(0, 7);
  return competenciaDoMes().slice(0, 7);
}

export function competenciaNormalizadaDoMes(competenciaYYYYMM: string): string | null {
  return normalizarCompetencia(competenciaYYYYMM);
}

export function textoDeNumeroParaFormulario(v: unknown): string {
  return textoDeNumeroFlexivel(v) ?? "";
}

export function formatarPct(valor: unknown, casas = 2): string {
  const n = typeof valor === "number" ? valor : Number(valor);
  if (!Number.isFinite(n)) return "—";
  return `${n.toLocaleString("pt-BR", {
    minimumFractionDigits: casas,
    maximumFractionDigits: Math.max(casas, 4),
  })}%`;
}

/** O payload estrito do PUT /api/v1/fiscal-rtc-aliquotas. */
export interface PayloadAliquotaPut {
  competencia: string;
  aliquota_das: number;
  anexo: number | null;
  faixa: number | null;
  p_ibs_partilha: number;
  p_cbs_partilha: number;
  observacao: string | null;
}

export interface ErroValidacaoAliquota {
  campo: string;
  mensagem: string;
}

/** Valida o formulário e devolve o corpo estrito do PUT ou os erros legíveis. */
export function montarPayloadAliquota(input: {
  competencia: string;
  aliquotaDas: string;
  anexo: string;
  faixa: string;
  pIbsPartilha: string;
  pCbsPartilha: string;
  observacao: string;
}): { ok: true; payload: PayloadAliquotaPut } | { ok: false; erros: ErroValidacaoAliquota[] } {
  const erros: ErroValidacaoAliquota[] = [];
  const competencia = normalizarCompetencia(input.competencia);
  if (!competencia) {
    erros.push({
      campo: "competencia",
      mensagem: "Competência inválida: informe mês e ano (ex.: 01/2027).",
    });
  }
  const aliquotaDas = numeroDoTexto(input.aliquotaDas);
  if (aliquotaDas === null || aliquotaDas < 0 || aliquotaDas > 100) {
    erros.push({
      campo: "aliquota_das",
      mensagem: "Alíquota efetiva do DAS deve estar entre 0 e 100%.",
    });
  }
  const anexo = input.anexo.trim() === "" ? null : Number(input.anexo);
  if (anexo !== null && (!Number.isInteger(anexo) || anexo < 1 || anexo > 5)) {
    erros.push({ campo: "anexo", mensagem: "Anexo deve ser um número de 1 a 5." });
  }
  const faixa = input.faixa.trim() === "" ? null : Number(input.faixa);
  if (faixa !== null && (!Number.isInteger(faixa) || faixa < 1 || faixa > 6)) {
    erros.push({ campo: "faixa", mensagem: "Faixa deve ser um número de 1 a 6." });
  }
  const pIbs = numeroDoTexto(input.pIbsPartilha);
  if (pIbs === null || pIbs < 0 || pIbs > 100) {
    erros.push({ campo: "p_ibs_partilha", mensagem: "Partilha do IBS deve estar entre 0 e 100%." });
  }
  const pCbs = numeroDoTexto(input.pCbsPartilha);
  if (pCbs === null || pCbs < 0 || pCbs > 100) {
    erros.push({ campo: "p_cbs_partilha", mensagem: "Partilha da CBS deve estar entre 0 e 100%." });
  }
  const observacao = input.observacao.trim();
  if (observacao.length > 500) {
    erros.push({ campo: "observacao", mensagem: "Observação: máximo 500 caracteres." });
  }
  if (erros.length > 0 || !competencia || aliquotaDas === null || pIbs === null || pCbs === null) {
    return { ok: false, erros };
  }
  return {
    ok: true,
    payload: {
      competencia,
      aliquota_das: aliquotaDas,
      anexo,
      faixa,
      p_ibs_partilha: pIbs,
      p_cbs_partilha: pCbs,
      observacao: observacao === "" ? null : observacao,
    },
  };
}
