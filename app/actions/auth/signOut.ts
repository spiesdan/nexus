"use server";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { audit } from "@/lib/audit";
import { COOKIE_SESSAO_P3 } from "@/lib/expedicao-bff/console-p3";
import { revogarSessoesConsoleDoUsuario } from "@/lib/expedicao-bff/console-sessoes-revogacao";

export async function signOut(): Promise<void> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const hdrs = await headers();
  await supabase.auth.signOut();

  // Logout único (§1-A): sair no Nexus encerra também a sessão do console
  // Ember (revoga as linhas opacas do usuário e limpa o cookie host-only).
  if (user) {
    await revogarSessoesConsoleDoUsuario(user.id, "logout");
  }

  // Clear active_org and console session cookies too.
  const store = await cookies();
  store.delete("active_org");
  store.delete(COOKIE_SESSAO_P3);

  if (user) {
    await audit({
      action: "auth.logout",
      actorUserId: user.id,
      requestId: hdrs.get("x-request-id"),
      ip: hdrs.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
      userAgent: hdrs.get("user-agent") ?? null,
    });
  }

  redirect("/login");
}
