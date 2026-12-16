/**
 * O PROCESSADOR DA FILA DE GEOCODIFICAÇÃO — um destino por evento.
 *
 * Roda fora do request, no cron `api/v1/cron/geocode`. As regras que ele não
 * pode quebrar:
 *
 *   - pino `manual`/`entrada` não é tocado (decisão humana vence o provedor);
 *   - falha do provedor NÃO apaga coordenada válida (patch sem lat/lng) e
 *     devolve `error`, que o dreno reagenda com backoff;
 *   - endereço incompleto não vira consulta: devolve `skipped` com o campo que
 *     falta, em vez de gastar requisição para receber vazio;
 *   - contato é CACHE: o update nunca escreve em `shipment_destinations`.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

import {
  camposFaltandoDoEndereco,
  motivoDoEnderecoIncompleto,
  motivoDaGeocodificacao,
  partesEfetivas,
  pinoTravado,
  precisaGeocodificar,
} from "./geocodificacao-automatica";
import { geocodificarComFallback, type ResultadoGeo } from "./geocodificacao";
import { propagarPinDoDestinoParaContato } from "./geocodificacao-contato";
import { patchDeGeocodificacao } from "./geocodificacao-patch";
import {
  EVENTO_GEOCODIFICAR_CONTATO,
  EVENTO_GEOCODIFICAR_DESTINO,
  EVENTOS_DE_GEOCODIFICACAO,
} from "./geocodificacao-fila";

/** Cinco tentativas de provedor antes de desistir; o backfill recolhe depois. */
export const MAX_TENTATIVAS_GEOCODE = 5;
const PROCESSANDO_PRESO_MS = 10 * 60 * 1000;

export interface EventoDeGeocode {
  id: string;
  organization_id: string;
  event_type: string;
  entity_id: string | null;
  attempts: number;
  created_at?: string;
}

export interface DependenciasDoGeocode {
  admin: SupabaseClient;
  /** Injetável no teste — a produção usa o Nominatim com fallback. */
  geocodificar?: typeof geocodificarComFallback;
  agora?: () => string;
}

export interface ResultadoDoEvento {
  status: "ok" | "skipped" | "error";
  detail: string;
}

interface LinhaDeDestino {
  id: string;
  contact_id?: string | null;
  endereco: string | null;
  numero: string | null;
  complemento: string | null;
  bairro: string | null;
  cidade: string | null;
  uf: string | null;
  cep: string | null;
  latitude: number | null;
  longitude: number | null;
  geo_status: string | null;
  geo_fonte: string | null;
  entrada_id: string | null;
}

interface LinhaDeContato {
  id: string;
  logradouro: string | null;
  numero_end: string | null;
  complemento: string | null;
  bairro: string | null;
  cidade: string | null;
  uf: string | null;
  cep: string | null;
  latitude: number | null;
  longitude: number | null;
  geo_status: string | null;
  geo_fonte: string | null;
}

function textoDoErro(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).split("\n", 1)[0]?.slice(0, 300) ?? "";
}

/**
 * Geocodifica UMA linha (destino ou contato) e devolve o desfecho.
 * Exportada para o teste medir a regra sem banco.
 */
export async function geocodificarLinha(
  orgId: string,
  entidade: "shipment_destination" | "contact",
  linha: LinhaDeDestino | LinhaDeContato,
  deps: DependenciasDoGeocode,
): Promise<ResultadoDoEvento> {
  const agora = deps.agora?.() ?? new Date().toISOString();
  const geocodificar = deps.geocodificar ?? geocodificarComFallback;

  const partes = partesEfetivas(
    {
      logradouro: "logradouro" in linha ? linha.logradouro : null,
      numero_end: "numero" in linha ? linha.numero : linha.numero_end,
      bairro: linha.bairro,
      cidade: linha.cidade,
      uf: linha.uf,
      cep: linha.cep,
    },
    "endereco" in linha ? linha.endereco : null,
  );
  const faltando = camposFaltandoDoEndereco(partes);
  const pino = {
    latitude: linha.latitude,
    longitude: linha.longitude,
    geo_status: linha.geo_status,
    geo_fonte: linha.geo_fonte,
    entrada: "entrada_id" in linha && linha.entrada_id ? { id: linha.entrada_id } : null,
  };

  if (pinoTravado(pino)) {
    return { status: "skipped", detail: "pino manual/entrada — não sobrescrito" };
  }
  if (!precisaGeocodificar(pino)) {
    return { status: "skipped", detail: "já resolvido" };
  }
  if (faltando.length > 0) {
    return {
      status: "skipped",
      detail: motivoDoEnderecoIncompleto(faltando) ?? `faltam: ${faltando.join(", ")}`,
    };
  }

  let resultado: ResultadoGeo;
  try {
    resultado = await geocodificar(partes, "endereco" in linha ? linha.endereco : null);
  } catch (err) {
    // Exceção do provedor é transitória: não apaga pino, e o dreno reagenda.
    logger.warn("[geocode.worker] provedor lançou", {
      organization_id: orgId,
      entidade,
      entidade_id: linha.id,
      erro: textoDoErro(err),
    });
    return { status: "error", detail: `provedor falhou: ${textoDoErro(err)}` };
  }

  const patch = patchDeGeocodificacao(resultado, agora);
  const { error } =
    entidade === "shipment_destination"
      ? await deps.admin
          .from("shipment_destinations")
          .update(patch)
          .eq("id", linha.id)
          .eq("organization_id", orgId)
      : await deps.admin
          .from("contacts")
          .update(patch)
          .eq("id", linha.id)
          .eq("organization_id", orgId);
  if (error) {
    return { status: "error", detail: `falha ao gravar: ${error.message}` };
  }

  if (
    entidade === "shipment_destination" &&
    resultado.estado === "ok" &&
    patch.latitude != null &&
    patch.longitude != null
  ) {
    const dl = linha as LinhaDeDestino;
    const propagacao = await propagarPinDoDestinoParaContato(
      deps.admin,
      {
        id: dl.id,
        organization_id: orgId,
        contact_id: dl.contact_id ?? null,
        endereco: dl.endereco,
        numero: dl.numero,
        cidade: dl.cidade,
        uf: dl.uf,
      },
      {
        latitude: patch.latitude,
        longitude: patch.longitude,
        geo_status: patch.geo_status,
        geo_fonte: patch.geo_fonte,
        geo_em: patch.geo_em,
      },
    );
    if (propagacao.motivo === "erro") {
      logger.warn("[geocode.worker] propagação para contato falhou", {
        organization_id: orgId,
        destination_id: dl.id,
        contact_id: dl.contact_id ?? null,
        erro: propagacao.erro ?? "erro",
      });
    }
  }

  if (resultado.estado === "erro") {
    return {
      status: "error",
      detail: `provedor falhou; ${motivoDaGeocodificacao({ geo_status: "erro" })}`,
    };
  }
  return {
    status: "ok",
    detail: `${resultado.estado}${resultado.precisao ? `:${resultado.precisao}` : ""}`,
  };
}

export async function processarEventoDeGeocodificacao(
  evento: EventoDeGeocode,
  deps: DependenciasDoGeocode,
): Promise<ResultadoDoEvento> {
  const orgId = evento.organization_id;
  const id = evento.entity_id;
  if (!id) return { status: "skipped", detail: "evento sem entity_id" };

  if (evento.event_type === EVENTO_GEOCODIFICAR_DESTINO) {
    const { data, error } = await deps.admin
      .from("shipment_destinations")
      .select(
        "id, contact_id, endereco, numero, complemento, bairro, cidade, uf, cep, latitude, longitude, geo_status, geo_fonte, entrada_id",
      )
      .eq("organization_id", orgId)
      .eq("id", id)
      .maybeSingle();
    if (error) return { status: "error", detail: `leitura do destino falhou: ${error.message}` };
    if (!data) return { status: "skipped", detail: "destino não encontrado" };
    return geocodificarLinha(orgId, "shipment_destination", data as unknown as LinhaDeDestino, deps);
  }

  if (evento.event_type === EVENTO_GEOCODIFICAR_CONTATO) {
    const { data, error } = await deps.admin
      .from("contacts")
      .select(
        "id, logradouro, numero_end, complemento, bairro, cidade, uf, cep, latitude, longitude, geo_status, geo_fonte",
      )
      .eq("organization_id", orgId)
      .eq("id", id)
      .maybeSingle();
    if (error) return { status: "error", detail: `leitura do contato falhou: ${error.message}` };
    if (!data) return { status: "skipped", detail: "contato não encontrado" };
    return geocodificarLinha(orgId, "contact", data as unknown as LinhaDeContato, deps);
  }

  return { status: "skipped", detail: `evento fora da fila: ${evento.event_type}` };
}

export interface ResumoDaDrenagem {
  lidos: number;
  concluidos: number;
  reagendados: number;
  falhas: number;
  mortos: number;
  orcamento_estourado: boolean;
}

function proximoBackoff(tentativas: number): string {
  const minutos = Math.pow(2, Math.max(1, tentativas));
  return new Date(Date.now() + minutos * 60_000).toISOString();
}

/**
 * Dreno DEDICADO — não usa o registry global do `event_log`, de propósito:
 * se usasse, o `event-log-drain` genérico passaria a puxar geocodificação em
 * lotes de 50 e estouraria o timeout de 45 s (cada endereço pode custar ~10 s).
 * Aqui o lote é pequeno e o orçamento é declarado.
 */
export async function drenarGeocodificacao(
  admin: SupabaseClient,
  deps: Omit<DependenciasDoGeocode, "admin">,
  opts: { limite?: number; orcamentoMs?: number } = {},
): Promise<ResumoDaDrenagem> {
  const limite = opts.limite ?? 3;
  const orcamentoMs = opts.orcamentoMs ?? 45_000;
  const inicio = Date.now();
  const resumo: ResumoDaDrenagem = {
    lidos: 0,
    concluidos: 0,
    reagendados: 0,
    falhas: 0,
    mortos: 0,
    orcamento_estourado: false,
  };

  const agoraIso = new Date().toISOString();
  const presoDesde = new Date(Date.now() - PROCESSANDO_PRESO_MS).toISOString();
  await admin
    .from("event_log")
    .update({ status: "pending", updated_at: agoraIso })
    .in("event_type", [...EVENTOS_DE_GEOCODIFICACAO])
    .eq("status", "processing")
    .lt("updated_at", presoDesde);

  const { data, error } = await admin
    .from("event_log")
    .select("id, organization_id, event_type, entity_id, attempts")
    .eq("status", "pending")
    .in("event_type", [...EVENTOS_DE_GEOCODIFICACAO])
    .or(`next_attempt_at.is.null,next_attempt_at.lte.${agoraIso}`)
    .order("created_at", { ascending: true })
    .limit(limite);
  if (error) {
    logger.error("[geocode.drain] select falhou", { erro: error.message });
    return resumo;
  }

  for (const bruto of data ?? []) {
    if (Date.now() - inicio > orcamentoMs) {
      resumo.orcamento_estourado = true;
      break;
    }
    const evento = bruto as unknown as EventoDeGeocode;
    resumo.lidos += 1;

    const { data: claimed } = await admin
      .from("event_log")
      .update({ status: "processing", updated_at: new Date().toISOString() })
      .eq("id", evento.id)
      .eq("status", "pending")
      .select("id");
    if (!claimed?.length) continue;

    const resultado = await processarEventoDeGeocodificacao(evento, { ...deps, admin });
    const atualizadoEm = new Date().toISOString();

    if (resultado.status === "error") {
      const tentativas = evento.attempts + 1;
      const morto = tentativas >= MAX_TENTATIVAS_GEOCODE;
      await admin
        .from("event_log")
        .update({
          status: morto ? "dead" : "pending",
          attempts: tentativas,
          last_error: resultado.detail,
          next_attempt_at: morto ? null : proximoBackoff(tentativas),
          updated_at: atualizadoEm,
        })
        .eq("id", evento.id);
      if (morto) resumo.mortos += 1;
      else resumo.reagendados += 1;
      continue;
    }

    await admin
      .from("event_log")
      .update({
        status: "done",
        last_error: resultado.status === "skipped" ? resultado.detail : null,
        updated_at: atualizadoEm,
      })
      .eq("id", evento.id);
    resumo.concluidos += 1;
  }

  return resumo;
}
