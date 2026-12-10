import { expect, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";
import { lerCreds, loginComoAdmin, type CredsE2E } from "./helpers/login-admin";

test.setTimeout(180_000);

/**
 * A API DO VÍNCULO, SEM MOCK — a metade que a captura do #1209 não prova.
 *
 * A tela mocka `page.route`; aqui a chamada vai à rota real do app, com cookie
 * de sessão `aal2` (o login faz TOTP de verdade). O que se mede:
 *
 *   1. GET lista o vínculo `pending` do próprio usuário, com o número mascarado
 *      e a validade do código; o vínculo de OUTRA pessoa não aparece;
 *   2. POST /approve do próprio vínculo ativa no banco (`active`, carimbos);
 *   3. POST /revoke do mesmo vínculo revoga (`revoked`, data);
 *   4. POST /approve do id alheio devolve o MESMO 404 de inexistente;
 *   5. POST /reject apaga o `pending` do próprio usuário.
 *
 * O vínculo pendente é semeado com o client de service role: o ato 2 (mensagem
 * no WhatsApp) já tem spec própria no ingest e exigiria WAHA aqui. O que este
 * spec prova é a AUTORIZAÇÃO e a transição, que é o que faltava.
 */

type CredsComIds = CredsE2E & {
  org_id: string;
  users: Record<string, { id: string; email: string; role: string }>;
};

const env = carregarEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const creds = lerCreds() as CredsComIds;
const ORG = creds.org_id;
const ADMIN_ID = creds.users.admin!.id;
const DONO_ID = creds.users.dono!.id;

const TELEFONE_PROPRIO = "+5511987654321";
const TELEFONE_ALHEIO = "+5511911112222";

function publicId(): string {
  const alfabeto = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  let saida = "";
  for (let i = 0; i < 4; i++) saida += alfabeto[Math.floor(Math.random() * alfabeto.length)];
  return saida;
}

async function semearPendente(input: {
  userId: string;
  phone: string;
  comDesafio: boolean;
}): Promise<string> {
  const { data, error } = await admin
    .from("user_phones")
    .insert({
      organization_id: ORG,
      user_id: input.userId,
      phone_e164: input.phone,
      status: "pending",
      proof_method: "whatsapp_code",
    })
    .select("id")
    .single();
  expect(error?.message ?? null).toBeNull();

  if (input.comDesafio) {
    const { error: erroDesafio } = await admin.from("user_phone_challenges").insert({
      organization_id: ORG,
      user_id: input.userId,
      public_id: publicId(),
      code_hash: "hash-de-teste",
      code_salt: "salt-de-teste",
      status: "consumed",
      consumed_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 600_000).toISOString(),
    });
    expect(erroDesafio?.message ?? null).toBeNull();
  }

  return (data as { id: string }).id;
}

async function limpar(): Promise<void> {
  await admin
    .from("user_phones")
    .delete()
    .eq("organization_id", ORG)
    .in("user_id", [ADMIN_ID, DONO_ID]);
  await admin
    .from("user_phone_challenges")
    .delete()
    .eq("organization_id", ORG)
    .in("user_id", [ADMIN_ID, DONO_ID]);
}

test("vínculo de telefone: listar, aprovar, revogar e recusar pelas rotas reais", async ({ page }) => {
  await limpar();
  await loginComoAdmin(page, creds);

  const proprio = await semearPendente({ userId: ADMIN_ID, phone: TELEFONE_PROPRIO, comDesafio: true });
  const alheio = await semearPendente({ userId: DONO_ID, phone: TELEFONE_ALHEIO, comDesafio: false });

  try {
    // 1) GET: só o próprio, mascarado, com a validade do código.
    const lista = await page.request.get("/api/v1/me/phone-links");
    expect(lista.status()).toBe(200);
    const corpoLista = (await lista.json()) as {
      data: { phone_links: Array<{ id: string; phone_masked: string; status: string; challenge_expires_at: string | null }> };
    };
    const ids = corpoLista.data.phone_links.map((v) => v.id);
    expect(ids).toContain(proprio);
    expect(ids).not.toContain(alheio);
    const meu = corpoLista.data.phone_links.find((v) => v.id === proprio)!;
    expect(meu.status).toBe("pending");
    expect(meu.phone_masked).toBe("+5511*****4321");
    expect(meu.challenge_expires_at).toBeTruthy();

    // 2) Aprovar o próprio: 200 e estado no banco.
    const aprova = await page.request.post(`/api/v1/me/phone-links/${proprio}/approve`, {
      data: { id: proprio },
    });
    expect(aprova.status()).toBe(200);
    const corpoAprova = (await aprova.json()) as { data: { status: string; approved_at: string | null } };
    expect(corpoAprova.data.status).toBe("active");
    expect(corpoAprova.data.approved_at).toBeTruthy();

    const { data: noBanco } = await admin
      .from("user_phones")
      .select("status, approved_at, verified_at")
      .eq("id", proprio)
      .single();
    expect(noBanco).toMatchObject({ status: "active" });
    expect(noBanco!.approved_at).toBeTruthy();
    expect(noBanco!.verified_at).toBeTruthy();

    // 3) Revogar o próprio: 200 e estado no banco.
    const revoga = await page.request.post(`/api/v1/me/phone-links/${proprio}/revoke`, {
      data: { id: proprio },
    });
    expect(revoga.status()).toBe(200);
    const { data: revogado } = await admin
      .from("user_phones")
      .select("status, revoked_at")
      .eq("id", proprio)
      .single();
    expect(revogado).toMatchObject({ status: "revoked" });
    expect(revogado!.revoked_at).toBeTruthy();

    // 4) Id de outra pessoa: mesmo 404 de inexistente.
    const alheioRes = await page.request.post(`/api/v1/me/phone-links/${alheio}/approve`, {
      data: { id: alheio },
    });
    expect(alheioRes.status()).toBe(404);
    const inexistente = await page.request.post(
      `/api/v1/me/phone-links/00000000-0000-4000-8000-000000000000/approve`,
      { data: { id: "00000000-0000-4000-8000-000000000000" } },
    );
    expect(inexistente.status()).toBe(404);

    // 5) Rejeitar um pending novo do próprio: apaga.
    const paraRecusar = await semearPendente({
      userId: ADMIN_ID,
      phone: "+5511977776666",
      comDesafio: false,
    });
    const recusa = await page.request.post(`/api/v1/me/phone-links/${paraRecusar}/reject`, {
      data: { id: paraRecusar },
    });
    expect(recusa.status()).toBe(200);
    const { data: apagado } = await admin
      .from("user_phones")
      .select("id")
      .eq("id", paraRecusar)
      .maybeSingle();
    expect(apagado).toBeNull();
  } finally {
    await limpar();
  }
});
