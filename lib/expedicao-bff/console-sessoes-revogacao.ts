/**
 * LOGOUT ÚNICO — revoga as sessões opacas `nexus_session` do usuário.
 *
 * A decisão do dono (02/01/2027 §1-A) é que sair no Nexus encerra também o
 * console Ember: o signout do Nexus (`app/actions/auth/signOut.ts`,
 * `app/api/auth/signout/route.ts`, `signOutEverywhere`) revoga TODAS as linhas
 * ativas de `expedicao_console_sessoes` do usuário (`revogado_em`, motivo
 * `logout`) e limpa o cookie `nexus_session`; `POST
 * /api/v1/expedicao/console/logout` continua revogando a própria linha.
 *
 * `user_id` vem SEMPRE do usuário autenticado (`getUser()`), nunca do request.
 * A falha de revogação não pode impedir a saída (o cookie do Supabase já foi
 * encerrado), por isso é best-effort e não loga token/PII.
 */
import { createAdminClient } from "@/lib/supabase/admin";

export async function revogarSessoesConsoleDoUsuario(
  userId: string,
  motivo = "logout",
): Promise<void> {
  if (!userId) return;
  try {
    const admin = createAdminClient();
    await admin
      .from("expedicao_console_sessoes")
      .update({
        revogado_em: new Date().toISOString(),
        revogado_motivo: motivo,
      })
      .eq("user_id", userId)
      .is("revogado_em", null);
  } catch {
    // Logout não falha por indisponibilidade da revogação complementar; o
    // Supabase encerrado + página exigindo getUser() já fecham a porta.
  }
}
