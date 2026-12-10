/**
 * PROVA DE MFA "NO TURNO" — o que separa uma sessão antiga de uma confirmação
 * feita agora.
 *
 * O produto já sabia responder duas perguntas: "esta sessão é aal2?" e "esta
 * pessoa tem fator cadastrado?". Nenhuma das duas é "o dono acabou de provar o
 * segundo fator". Uma sessão aal2 de ontem continua aal2 hoje; o desenho do
 * vínculo de telefone exige prova NO TURNO, porque o gesto autoriza o número
 * que depois vai confirmar escrita pelo WhatsApp.
 *
 * O Supabase põe no JWT da sessão:
 *   - `session_id`: qual sessão de auth é esta (vai para `verified_session_id`);
 *   - `aal`: `aal1` | `aal2`;
 *   - `amr`: os métodos usados, com timestamp em segundos.
 *
 * A janela é explícita e curta. Quem tem TOTP e provou agora passa. Quem não
 * tem TOTP cadastrado usa a reconfirmação de senha — o "mínimo explícito" que
 * o desenho permite, em vez de inventar um fator que o produto não tem.
 */

/** Janela em que uma prova de segundo fator conta como "deste turno". */
export const JANELA_DE_MFA_FRESCO_SEG = 5 * 60;

export interface ClaimsDoAcesso {
  sub?: string;
  session_id?: string;
  aal?: string;
  amr?: Array<{ method?: string; timestamp?: number }>;
}

/**
 * Decodifica o payload do JWT SEM verificar assinatura — a autenticação já foi
 * feita por `getUser()` (via `requireRole`), e o token veio do cookie da sessão
 * validada. Isto lê claims, não autentica ninguém.
 */
export function claimsDoAccessToken(token: string | null | undefined): ClaimsDoAcesso | null {
  if (!token) return null;
  const partes = token.split(".");
  if (partes.length < 2) return null;
  try {
    const json = Buffer.from(partes[1]!, "base64url").toString("utf8");
    const claims = JSON.parse(json) as ClaimsDoAcesso;
    return claims && typeof claims === "object" ? claims : null;
  } catch {
    return null;
  }
}

/**
 * O segundo fator foi provado dentro da janela? Só `aal2` + TOTP recente.
 *
 * Um `amr` sem timestamp não conta: não dá para saber quando foi, e "não sei"
 * falha fechado.
 */
export function mfaFrescoNoTurno(claims: ClaimsDoAcesso | null, agoraMs = Date.now()): boolean {
  if (!claims || claims.aal !== "aal2" || !Array.isArray(claims.amr)) return false;

  const limite = agoraMs - JANELA_DE_MFA_FRESCO_SEG * 1000;
  return claims.amr.some((fator) => {
    if (fator?.method !== "totp") return false;
    const ts = typeof fator.timestamp === "number" ? fator.timestamp * 1000 : NaN;
    return Number.isFinite(ts) && ts >= limite && ts <= agoraMs + 60_000;
  });
}
