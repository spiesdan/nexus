"use server";

import { headers, cookies } from "next/headers";
import { redirect } from "next/navigation";

import { createClient } from "@/lib/supabase/server";
import { audit } from "@/lib/audit";
import { COOKIE_SESSAO_P3 } from "@/lib/expedicao-bff/console-p3";
import { revogarSessoesConsoleDoUsuario } from "@/lib/expedicao-bff/console-sessoes-revogacao";

export async function signOutEverywhere(): Promise<void> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const hdrs = await headers();
  const requestId = hdrs.get("x-request-id");

  await supabase.auth.signOut({ scope: "global" });

  // Logout único (§1-A): sair em todos os dispositivos encerra também as
  // sessões opacas do console Ember do usuário no host do Nexus.
  if (user) {
    await revogarSessoesConsoleDoUsuario(user.id, "logout");
  }
  const store = await cookies();
  store.delete("active_org");
  store.delete(COOKIE_SESSAO_P3);

  if (user) {
    await audit({
      action: "auth.logout",
      actorUserId: user.id,
      requestId,
      metadata: { scope: "global" },
    });
  }
  redirect("/login");
}
