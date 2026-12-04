/**
 * A FILA DURÁVEL DA GEOCODIFICAÇÃO — `event_log`, não `setTimeout`.
 *
 * Pedido criado/importado e destino criado não podem esperar 1,1 s por consulta
 * dentro do request. E também não podem perder o trabalho se o processo cair
 * logo depois de responder: por isso a fila é uma linha em `event_log`, drenada
 * pelo cron `api/v1/cron/geocode` (a cada minuto) com claim, backoff e teto de
 * tentativas. O padrão é o mesmo dos outros workers do repo: trigger/handler
 * não faz HTTP, cron consome.
 *
 * Os eventos são emitidos pelo `emit_event` canônico (security definer), então
 * a autorização de organização continua valendo para quem chama pela sessão.
 */
import { logger } from "@/lib/logger";

import {
  camposFaltandoDoEndereco,
  motivoDoEnderecoIncompleto,
  partesEfetivas,
  precisaGeocodificar,
} from "./geocodificacao-automatica";
import type { PartesEndereco } from "./geocodificacao";

export const EVENTO_GEOCODIFICAR_DESTINO = "shipment.geocode_requested";
export const EVENTO_GEOCODIFICAR_CONTATO = "contact.geocode_requested";
export const EVENTOS_DE_GEOCODIFICACAO = [
  EVENTO_GEOCODIFICAR_DESTINO,
  EVENTO_GEOCODIFICAR_CONTATO,
] as const;

export interface ResultadoDaFila {
  enfileirados: number;
  ignorados: number;
  incompletos: { id: string; campos_faltando: string[]; motivo: string }[];
  erros: number;
}

interface FilaSelect {
  eq: (coluna: string, valor: unknown) => FilaSelect;
  in: (coluna: string, valores: unknown[]) => PromiseLike<{ data: unknown; error: unknown }>;
}

/**
 * O mínimo do client que esta fila usa. Um tipo estrutural evita acoplar a
 * fila ao client tipado do Supabase — e deixa o teste medir a regra com um
 * falso, como `destinos-do-banco.test.ts` já faz.
 */
export interface ClienteDaFila {
  from: (tabela: string) => {
    select: (colunas: string) => FilaSelect;
  };
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => PromiseLike<{ error: { message: string } | null }>;
}

interface LinhaDeEndereco {
  id: string;
  organization_id?: string;
  endereco?: string | null;
  logradouro?: string | null;
  numero?: string | null;
  numero_end?: string | null;
  complemento?: string | null;
  bairro?: string | null;
  cidade?: string | null;
  uf?: string | null;
  cep?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  geo_status?: string | null;
  geo_fonte?: string | null;
  entrada_id?: string | null;
}

function partesDaLinha(linha: LinhaDeEndereco): PartesEndereco {
  return partesEfetivas(
    {
      logradouro: linha.logradouro ?? null,
      numero_end: linha.numero ?? linha.numero_end ?? null,
      bairro: linha.bairro ?? null,
      cidade: linha.cidade ?? null,
      uf: linha.uf ?? null,
      cep: linha.cep ?? null,
    },
    linha.endereco ?? null,
  );
}

function pinoDaLinha(linha: LinhaDeEndereco) {
  return {
    latitude: linha.latitude ?? null,
    longitude: linha.longitude ?? null,
    geo_status: linha.geo_status ?? "pendente",
    geo_fonte: linha.geo_fonte ?? null,
    entrada: linha.entrada_id ? { id: linha.entrada_id } : null,
  };
}

async function emitir(
  sb: ClienteDaFila,
  orgId: string,
  evento: string,
  entidade: "shipment_destination" | "contact",
  id: string,
  requestId?: string,
): Promise<boolean> {
  try {
    const { error } = await sb.rpc("emit_event", {
      p_event_type: evento,
      p_entity_kind: entidade,
      p_entity_id: id,
      p_payload: entidade === "shipment_destination" ? { destination_id: id } : { contact_id: id },
      p_metadata: {
        origem: "geocodificacao-automatica",
        ...(requestId ? { request_id: requestId } : {}),
      },
      p_organization_id: orgId,
    });
    if (error) {
      logger.warn("[geocodificacao.fila] emit_event falhou", {
        evento,
        entidade_id: id,
        organization_id: orgId,
        erro: error.message,
      });
      return false;
    }
    return true;
  } catch (err) {
    // A fila é best-effort no caminho da request: perder o evento não pode
    // derrubar a criação da carga/pedido. A tela e o backfill reenfileiram.
    logger.warn("[geocodificacao.fila] emit_event lançou", {
      evento,
      entidade_id: id,
      organization_id: orgId,
      erro: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

/**
 * Enfileira os DESTINOS que têm endereço completo e pino refazível.
 *
 * Devolve também os incompletos com o campo que falta — quem chama pode
 * mostrar isso na hora, sem esperar o cron. Falha de enfileiramento NÃO
 * derruba a carga: o pino pode ser refeito pela tela/backfill, e abortar aqui
 * trocaria um aviso por uma carga que não abre.
 */
export async function enfileirarGeocodificacaoDeDestinos(
  sb: ClienteDaFila,
  orgId: string,
  destinationIds: string[],
  requestId?: string,
): Promise<ResultadoDaFila> {
  const resultado: ResultadoDaFila = { enfileirados: 0, ignorados: 0, incompletos: [], erros: 0 };
  const ids = [...new Set(destinationIds.filter(Boolean))];
  if (ids.length === 0) return resultado;

  const { data, error } = await sb
    .from("shipment_destinations")
    .select(
      "id, endereco, numero, complemento, bairro, cidade, uf, cep, latitude, longitude, geo_status, geo_fonte, entrada_id",
    )
    .eq("organization_id", orgId)
    .in("id", ids);
  if (error || !data) {
    resultado.erros = ids.length;
    return resultado;
  }

  for (const linha of data as unknown as LinhaDeEndereco[]) {
    const partes = partesDaLinha(linha);
    const faltando = camposFaltandoDoEndereco(partes);
    if (faltando.length > 0) {
      resultado.incompletos.push({
        id: linha.id,
        campos_faltando: faltando,
        motivo: motivoDoEnderecoIncompleto(faltando) ?? "",
      });
      resultado.ignorados += 1;
      continue;
    }
    if (!precisaGeocodificar(pinoDaLinha(linha))) {
      resultado.ignorados += 1;
      continue;
    }
    if (await emitir(sb, orgId, EVENTO_GEOCODIFICAR_DESTINO, "shipment_destination", linha.id, requestId)) {
      resultado.enfileirados += 1;
    } else {
      resultado.erros += 1;
    }
  }
  return resultado;
}

/**
 * Enfileira o CACHE do contato. Nunca toca em destino: o destino é a fonte do
 * pino, e o contato só serve de prefill para a próxima carga.
 */
export async function enfileirarGeocodificacaoDeContato(
  sb: ClienteDaFila,
  orgId: string,
  contactId: string,
  requestId?: string,
): Promise<ResultadoDaFila> {
  const resultado: ResultadoDaFila = { enfileirados: 0, ignorados: 0, incompletos: [], erros: 0 };
  const { data, error } = await sb
    .from("contacts")
    .select(
      "id, logradouro, numero_end, complemento, bairro, cidade, uf, cep, latitude, longitude, geo_status, geo_fonte",
    )
    .eq("organization_id", orgId)
    .in("id", [contactId]);
  if (error || !data) {
    resultado.erros = 1;
    return resultado;
  }
  const linha = (data as unknown as LinhaDeEndereco[])[0];
  if (!linha) {
    resultado.ignorados = 1;
    return resultado;
  }
  const partes = partesDaLinha(linha);
  const faltando = camposFaltandoDoEndereco(partes);
  if (faltando.length > 0) {
    resultado.incompletos.push({
      id: linha.id,
      campos_faltando: faltando,
      motivo: motivoDoEnderecoIncompleto(faltando) ?? "",
    });
    resultado.ignorados = 1;
    return resultado;
  }
  if (!precisaGeocodificar(pinoDaLinha(linha))) {
    resultado.ignorados = 1;
    return resultado;
  }
  if (await emitir(sb, orgId, EVENTO_GEOCODIFICAR_CONTATO, "contact", linha.id, requestId)) {
    resultado.enfileirados = 1;
  } else {
    resultado.erros = 1;
  }
  return resultado;
}
