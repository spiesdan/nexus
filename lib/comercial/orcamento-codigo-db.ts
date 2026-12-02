import type { SupabaseClient } from "@supabase/supabase-js";

import {
  codigoDoOrcamento,
  gerarSementeDoOrcamento,
  hashDoCodigo,
} from "./orcamento-codigo";
import { verificarOrcamento, type CargaDoLink } from "./orcamento-link";

/** O link curto vale 30 dias — a mesma expectativa que o v1 já criou. */
export const VALIDADE_DO_CODIGO_DIAS = 30;

/**
 * Resolve o CÓDIGO pelo hash, numa consulta só. `revoked_at is null` e
 * `expires_at > agora` colapsam inválido/expirado/revogado em "sem linha" —
 * a página não distingue (e não busca o pedido nesse caminho).
 *
 * A linha carrega `organization_id` e `order_id`; quem lê o pedido usa os dois.
 * A URL não tem organização.
 */
export async function resolverCodigoDoOrcamento(
  admin: SupabaseClient,
  codigo: string,
  agoraMs = Date.now(),
): Promise<CargaDoLink | null> {
  const { data, error } = await admin
    .from("orcamento_links")
    .select("organization_id, order_id, expires_at")
    .eq("codigo_hash", hashDoCodigo(codigo))
    .is("revoked_at", null)
    .gt("expires_at", new Date(agoraMs).toISOString())
    .maybeSingle();
  if (error) throw new Error("orcamento_link_query_failed");
  const row = data as unknown as {
    organization_id: string;
    order_id: string;
    expires_at: string;
  } | null;
  if (!row) return null;
  return {
    orderId: row.order_id,
    orgId: row.organization_id,
    expiraEm: Math.floor(new Date(row.expires_at).getTime() / 1000),
  };
}

/**
 * Um resolvedor por formato, SEM fallback: `v1.` só tenta o v1; 12 chars
 * canônicos só tentam o código; o resto é inválido.
 */
export async function resolverSegmentoDoOrcamento(
  admin: SupabaseClient,
  segmento: string,
  agoraMs = Date.now(),
): Promise<CargaDoLink | null> {
  if (segmento.startsWith("v1.")) return verificarOrcamento(segmento, agoraMs);
  if (!/^[0-9A-HJKMNP-TV-Z]{12}$/.test(segmento)) return null;
  return resolverCodigoDoOrcamento(admin, segmento, agoraMs);
}

async function codigoAtivo(
  admin: SupabaseClient,
  organizationId: string,
  orderId: string,
): Promise<{
  semente: string;
  codigo_hash: string;
  expires_at: string;
} | null> {
  const { data, error } = await admin
    .from("orcamento_links")
    .select("semente, codigo_hash, expires_at")
    .eq("organization_id", organizationId)
    .eq("order_id", orderId)
    .is("revoked_at", null)
    .maybeSingle();
  if (error) throw new Error("orcamento_link_query_failed");
  return data as unknown as {
    semente: string;
    codigo_hash: string;
    expires_at: string;
  } | null;
}

/**
 * Emite/reusa o código ativo. O código é HMAC(pedido + semente) truncado; a
 * semente é aleatória por linha (não é contador), então reusar não exige
 * guardar o código em claro. Revogar = `revoked_at` + semente nova.
 *
 * Colisão de hash/unique tenta de novo — nunca devolve 500 por azar.
 */
export async function garantirCodigoDoOrcamento(
  admin: SupabaseClient,
  p: {
    organizationId: string;
    orderId: string;
    createdBy: string;
    agoraMs?: number;
  },
): Promise<string> {
  const agora = p.agoraMs ?? Date.now();
  const atual = await codigoAtivo(admin, p.organizationId, p.orderId);

  if (atual && new Date(atual.expires_at).getTime() > agora) {
    const codigo = codigoDoOrcamento(p.orderId, atual.semente);
    if (hashDoCodigo(codigo) === atual.codigo_hash) return codigo;
  }

  if (atual) {
    const { error } = await admin
      .from("orcamento_links")
      .update({ revoked_at: new Date(agora).toISOString() })
      .eq("organization_id", p.organizationId)
      .eq("order_id", p.orderId)
      .is("revoked_at", null);
    if (error) throw new Error("orcamento_link_revoke_failed");
  }

  const expiresAt = new Date(agora + VALIDADE_DO_CODIGO_DIAS * 86_400_000).toISOString();
  for (let tentativa = 0; tentativa < 5; tentativa += 1) {
    const semente = gerarSementeDoOrcamento();
    const codigo = codigoDoOrcamento(p.orderId, semente);
    const { error } = await admin.from("orcamento_links").insert({
      organization_id: p.organizationId,
      order_id: p.orderId,
      codigo_hash: hashDoCodigo(codigo),
      semente,
      expires_at: expiresAt,
      created_by: p.createdBy,
    });
    if (!error) return codigo;
    if (error.code !== "23505") throw new Error("orcamento_link_insert_failed");
    // Concorrência: outra requisição criou o ativo. Devolve o dela.
    const concorrente = await codigoAtivo(admin, p.organizationId, p.orderId);
    if (concorrente && new Date(concorrente.expires_at).getTime() > agora) {
      return codigoDoOrcamento(p.orderId, concorrente.semente);
    }
  }

  throw new Error("orcamento_link_colisao");
}
