import { expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

import { carregarEnvLocal } from "../../../scripts/lib/env-de-teste";

import { lerCreds } from "./login-admin";

/**
 * SEED DO VÍNCULO DE TELEFONE PARA O E2E.
 *
 * A tela agora fala com a API real (`/api/v1/me/phone-links`), e um `pending`
 * só nasce do ato 2 — a mensagem chega pelo WhatsApp e o ingest cria a linha.
 * Um teste de tela não pode depender de WAHA, então a linha é escrita direto
 * no banco com service role, no formato que o ingest produziria: mesma tabela,
 * mesmas colunas, mesmo CHECK de coerência de status.
 *
 * Nada aqui é mock de API: o GET, o approve, o reject e o revoke são os da
 * rota de produção.
 */

function adminDeTeste() {
  const env = carregarEnvLocal();
  return createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

export interface DadosDoAdmin {
  orgId: string;
  userId: string;
}

/** Organização e usuário do `e2e-admin`, resolvidos no banco, não por suposição. */
export async function dadosDoAdmin(): Promise<DadosDoAdmin> {
  const creds = lerCreds();
  const email = creds.users.admin!.email;
  const admin = adminDeTeste();

  const { data: lista, error: erroUsuario } = await admin.auth.admin.listUsers({
    page: 1,
    perPage: 200,
  });
  expect(erroUsuario, "não deu para listar usuários do seed").toBeNull();
  const usuario = lista.users.find((u) => u.email === email);
  expect(usuario, `usuário ${email} não existe no banco de e2e`).toBeTruthy();

  const { data: orgs, error: erroOrg } = await admin
    .from("user_organizations")
    .select("organization_id, role")
    .eq("user_id", usuario!.id)
    .is("revoked_at", null);
  expect(erroOrg, "não deu para ler a organização do admin").toBeNull();
  const org = orgs?.find((o) => o.role === "admin") ?? orgs?.[0];
  expect(org, `${email} não tem organização ativa`).toBeTruthy();

  return { orgId: org!.organization_id, userId: usuario!.id };
}

/** Telefone único por execução: a organização não aceita o mesmo número duas vezes. */
export function telefoneDeTeste(carimbo = Date.now()): string {
  const sufixo = String(carimbo).slice(-8).padStart(8, "0");
  return `+5547${sufixo}`;
}

/** Zera os vínculos do admin de e2e para o estado inicial ser o mesmo em todo run. */
export async function limparVinculos(): Promise<void> {
  const { orgId, userId } = await dadosDoAdmin();
  const admin = adminDeTeste();
  const { error } = await admin
    .from("user_phones")
    .delete()
    .eq("organization_id", orgId)
    .eq("user_id", userId);
  expect(error, "não deu para limpar os vínculos do admin de e2e").toBeNull();
}

/**
 * Escreve a linha como o ato 2 faria. `active` recebe os dois carimbos que o
 * CHECK do banco exige (`verified_at` e `approved_at`).
 */
export async function semearVinculo(
  status: "pending" | "active",
  telefone: string,
): Promise<{ id: string }> {
  const { orgId, userId } = await dadosDoAdmin();
  const admin = adminDeTeste();
  const agora = new Date().toISOString();
  const { data, error } = await admin
    .from("user_phones")
    .insert({
      organization_id: orgId,
      user_id: userId,
      phone_e164: telefone,
      status,
      ...(status === "active" ? { verified_at: agora, approved_at: agora } : {}),
    })
    .select("id")
    .single();
  expect(error, "não deu para semear o vínculo").toBeNull();
  return { id: (data as { id: string }).id };
}

/** Os 4 últimos dígitos, para casar com o mascarado que o servidor devolve. */
export function ultimos4(telefone: string): string {
  return telefone.replace(/\D/g, "").slice(-4);
}
