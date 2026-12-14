/**
 * A PONTE COM A API DA RECEITA — alíquota efetiva do Simples, por CNPJ e mês.
 *
 * A Receita prometeu disponibilizar em produção, até 01/01/2027, uma API para
 * consulta das alíquotas efetivas do IBS/CBS apuradas pelo Simples Nacional
 * puro. Esta camada é o adaptador: quando a URL existir, ela entra em
 * `RFB_RTC_ALIQUOTAS_URL` e nada mais muda.
 *
 * Enquanto a URL não existir, `status: "indisponivel"` — e NÃO um número
 * aproximado. Alíquota inventada vira crédito errado na nota do cliente.
 *
 * ─── CONTRATO QUE ESTE ADAPTADOR ESPERA ────────────────────────────────────
 *
 *   GET {RFB_RTC_ALIQUOTAS_URL}?cnpj=<14 dígitos>&competencia=<AAAA-MM>
 *   Authorization: Bearer <RFB_RTC_ALIQUOTAS_TOKEN>   (se configurado)
 *
 *   200 → { "pIbsSn": 0.42, "pCbsSn": 3.10 }
 *         (também aceita { "aliquota": { ... } } e número em texto)
 *
 * Os valores são PERCENTUAIS (0 a 100), como os campos `pIBSSN`/`pCBSSN` do
 * XML. Se a Receita publicar em fração (0,0042), o adaptador precisa de uma
 * conversão EXPLÍCITA — não há adivinhação por faixa, porque 0,42 e 42 são o
 * mesmo desenho de resposta e 100× de diferença no tributo.
 */

import { z } from "zod";

const respostaSchema = z.object({
  pIbsSn: z.coerce.number().min(0).max(100),
  pCbsSn: z.coerce.number().min(0).max(100),
});

const respostaAninhadaSchema = z.object({
  aliquota: respostaSchema,
});

export type ConsultaAliquota =
  | { status: "ok"; pIbsSn: number; pCbsSn: number }
  | { status: "indisponivel"; motivo: string }
  | { status: "erro"; motivo: string; httpStatus?: number };

export interface EntradaDaConsulta {
  cnpj: string;
  /** `YYYY-MM-01` da competência. */
  competencia: string;
  /** Injetáveis para teste; em produção vêm de `env`/`fetch`. */
  url?: string;
  token?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/** Só os 14 dígitos do CNPJ entram na consulta. */
export function cnpjDaConsulta(documento: string | null | undefined): string | null {
  const digitos = (documento ?? "").replace(/\D/g, "");
  return digitos.length === 14 ? digitos : null;
}

export async function consultarAliquotaSn(entrada: EntradaDaConsulta): Promise<ConsultaAliquota> {
  const url = (entrada.url ?? "").trim();
  if (url === "") {
    return {
      status: "indisponivel",
      motivo:
        "A API da Receita para as alíquotas efetivas do Simples ainda não tem endpoint público " +
        "configurado (RFB_RTC_ALIQUOTAS_URL vazia). Cadastre a alíquota do mês com a memória de cálculo.",
    };
  }

  const cnpj = cnpjDaConsulta(entrada.cnpj);
  if (!cnpj) {
    return { status: "erro", motivo: "CNPJ do emitente ausente ou inválido (14 dígitos)." };
  }

  const alvo = new URL(url);
  alvo.searchParams.set("cnpj", cnpj);
  alvo.searchParams.set("competencia", entrada.competencia.slice(0, 7));

  const fetchImpl = entrada.fetchImpl ?? fetch;
  try {
    const resposta = await fetchImpl(alvo, {
      method: "GET",
      headers: {
        accept: "application/json",
        ...(entrada.token ? { authorization: `Bearer ${entrada.token}` } : {}),
      },
      // Timeout por `AbortSignal`: a rota do cron não pode ficar pendurada na
      // Receita e travar o tick inteiro.
      signal: AbortSignal.timeout(entrada.timeoutMs ?? 10_000),
    });

    if (!resposta.ok) {
      return {
        status: "erro",
        motivo: `A API respondeu ${resposta.status}.`,
        httpStatus: resposta.status,
      };
    }

    const corpo: unknown = await resposta.json().catch(() => null);
    const direto = respostaSchema.safeParse(corpo);
    if (direto.success) {
      return { status: "ok", pIbsSn: direto.data.pIbsSn, pCbsSn: direto.data.pCbsSn };
    }
    const aninhado = respostaAninhadaSchema.safeParse(corpo);
    if (aninhado.success) {
      return {
        status: "ok",
        pIbsSn: aninhado.data.aliquota.pIbsSn,
        pCbsSn: aninhado.data.aliquota.pCbsSn,
      };
    }
    return {
      status: "erro",
      motivo: "Resposta fora do contrato (pIbsSn/pCbsSn em percentual, 0 a 100).",
    };
  } catch (e) {
    const motivo = e instanceof Error ? e.message : "Falha de rede.";
    return { status: "erro", motivo: `Não foi possível consultar: ${motivo}` };
  }
}
