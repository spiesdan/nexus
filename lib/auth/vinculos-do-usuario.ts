/**
 * LISTAR, APROVAR, RECUSAR E REVOGAR O VÍNCULO DE TELEFONE (ato 3).
 *
 * O ato 1 (emitir o código) e o ato 2 (receber a mensagem e criar `pending`)
 * vivem em `vinculo-de-telefone.ts`. Aqui fica a decisão humana: o dono vê o
 * número no app e aprova, recusa ou revoga.
 *
 * ─── O que estas funções NÃO fazem ──────────────────────────────────────────
 *
 *   - não escolhem organização nem usuário: `organization_id` e `user_id` chegam
 *     resolvidos do servidor (cookie/guard), nunca do corpo;
 *   - não autenticam nem provam MFA: isso é da rota, antes daqui;
 *   - não tornam `active` por outro caminho: a única transição é
 *     `pending → active`, condicional no UPDATE, com `verified_at` e
 *     `approved_at` no mesmo instante (o CHECK do banco exige os dois);
 *   - não devolvem o vínculo de outra pessoa: toda consulta filtra org + user,
 *     e "não achei" é indistinguível de "não é seu" na resposta.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { telefoneMascarado } from "./vinculo-de-telefone";

export type StatusDoVinculo = "pending" | "active" | "revoked";

interface LinhaDoVinculo {
  id: string;
  phone_e164: string;
  status: StatusDoVinculo;
  created_at: string;
  approved_at: string | null;
  revoked_at: string | null;
}

/** O formato do contrato (`hooks/settings/useVinculoDeTelefone.ts`). */
export interface VinculoDoUsuario {
  id: string;
  phone_e164: string;
  phone_masked: string;
  status: StatusDoVinculo;
  created_at: string;
  approved_at: string | null;
  revoked_at: string | null;
  challenge_expires_at: string | null;
}

const COLUNAS = "id, phone_e164, status, created_at, approved_at, revoked_at";

function paraContrato(linha: LinhaDoVinculo, challengeExpiresAt: string | null = null): VinculoDoUsuario {
  return {
    id: linha.id,
    phone_e164: linha.phone_e164,
    phone_masked: telefoneMascarado(linha.phone_e164),
    status: linha.status,
    created_at: linha.created_at,
    approved_at: linha.approved_at,
    revoked_at: linha.revoked_at,
    challenge_expires_at: linha.status === "pending" ? challengeExpiresAt : null,
  };
}

async function expiracaoDoDesafioPendente(
  admin: SupabaseClient,
  organizationId: string,
  userId: string,
): Promise<string | null> {
  // O vínculo não guarda o id do desafio; o que interessa à tela é a validade
  // do código que o gerou. Há um `pending` por usuário/org, então o último
  // desafio consumido é o certo.
  const { data } = await admin
    .from("user_phone_challenges")
    .select("expires_at")
    .eq("organization_id", organizationId)
    .eq("user_id", userId)
    .eq("status", "consumed")
    .order("consumed_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data as { expires_at?: string } | null)?.expires_at ?? null;
}

/** Lista os vínculos do próprio usuário na organização ativa. */
export async function listarVinculosDoUsuario(args: {
  admin: SupabaseClient;
  organizationId: string;
  userId: string;
}): Promise<VinculoDoUsuario[]> {
  const { data, error } = await args.admin
    .from("user_phones")
    .select(COLUNAS)
    .eq("organization_id", args.organizationId)
    .eq("user_id", args.userId)
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) throw new Error(error.message);

  const linhas = (data ?? []) as unknown as LinhaDoVinculo[];
  const temPendente = linhas.some((linha) => linha.status === "pending");
  const expiracao = temPendente
    ? await expiracaoDoDesafioPendente(args.admin, args.organizationId, args.userId)
    : null;
  return linhas.map((linha) => paraContrato(linha, expiracao));
}

/**
 * `pending → active`. O UPDATE condicional é a trava contra duas aprovações
 * concorrentes: a segunda encontra a linha já `active` e recebe o mesmo estado,
 * sem regravar carimbos.
 */
export async function aprovarVinculoDoUsuario(args: {
  admin: SupabaseClient;
  organizationId: string;
  userId: string;
  id: string;
}): Promise<VinculoDoUsuario | null> {
  const agora = new Date().toISOString();
  const { data, error } = await args.admin
    .from("user_phones")
    .update({ status: "active", verified_at: agora, approved_at: agora })
    .eq("id", args.id)
    .eq("organization_id", args.organizationId)
    .eq("user_id", args.userId)
    .eq("status", "pending")
    .select(COLUNAS)
    .maybeSingle();
  if (error) throw new Error(error.message);

  const aprovado = (data as unknown as LinhaDoVinculo | null) ?? null;
  if (aprovado) return paraContrato(aprovado);

  // Já ativo e ainda do usuário: repetir a aprovação é idempotente. Qualquer
  // outro caso (não existe, é de outro, está revogado) devolve `null`, e a rota
  // responde 404 uniforme.
  const { data: atual, error: erroLeitura } = await args.admin
    .from("user_phones")
    .select(COLUNAS)
    .eq("id", args.id)
    .eq("organization_id", args.organizationId)
    .eq("user_id", args.userId)
    .maybeSingle();
  if (erroLeitura) throw new Error(erroLeitura.message);
  const linha = (atual as unknown as LinhaDoVinculo | null) ?? null;
  return linha?.status === "active" ? paraContrato(linha) : null;
}

/** Recusa: apaga o `pending` do próprio usuário. */
export async function recusarVinculoDoUsuario(args: {
  admin: SupabaseClient;
  organizationId: string;
  userId: string;
  id: string;
}): Promise<boolean> {
  const { data, error } = await args.admin
    .from("user_phones")
    .delete()
    .eq("id", args.id)
    .eq("organization_id", args.organizationId)
    .eq("user_id", args.userId)
    .eq("status", "pending")
    .select("id")
    .maybeSingle();
  if (error) throw new Error(error.message);
  return Boolean(data);
}

/** Revoga o vínculo ativo do próprio usuário. Repetir devolve o mesmo estado. */
export async function revogarVinculoDoUsuario(args: {
  admin: SupabaseClient;
  organizationId: string;
  userId: string;
  id: string;
}): Promise<VinculoDoUsuario | null> {
  const agora = new Date().toISOString();
  const { data, error } = await args.admin
    .from("user_phones")
    .update({ status: "revoked", revoked_at: agora, revoked_reason: "revoked_by_user" })
    .eq("id", args.id)
    .eq("organization_id", args.organizationId)
    .eq("user_id", args.userId)
    .eq("status", "active")
    .select(COLUNAS)
    .maybeSingle();
  if (error) throw new Error(error.message);

  const revogado = (data as unknown as LinhaDoVinculo | null) ?? null;
  if (revogado) return paraContrato(revogado);

  const { data: atual, error: erroLeitura } = await args.admin
    .from("user_phones")
    .select(COLUNAS)
    .eq("id", args.id)
    .eq("organization_id", args.organizationId)
    .eq("user_id", args.userId)
    .maybeSingle();
  if (erroLeitura) throw new Error(erroLeitura.message);
  const linha = (atual as unknown as LinhaDoVinculo | null) ?? null;
  return linha?.status === "revoked" ? paraContrato(linha) : null;
}
