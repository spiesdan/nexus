/**
 * A prova de MFA que o servidor lê da SESSÃO, nunca do corpo.
 *
 * `requireRole` já autenticou e barrou sessão `aal1` de quem tem fator. O que
 * falta para as mutações do vínculo é a prova **deste turno**: `aal2` + TOTP
 * verificado nos últimos 5 minutos (`mfaFrescoNoTurno`). O token vem do cookie
 * que o `getUser()` já validou; aqui só se leem claims, como na emissão.
 */
import { claimsDoAccessToken, mfaFrescoNoTurno } from "./prova-de-mfa-no-turno";
import { createClient } from "@/lib/supabase/server";

export async function mfaFrescaNaSessao(): Promise<boolean> {
  const supabase = await createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();
  return mfaFrescoNoTurno(claimsDoAccessToken(session?.access_token));
}
