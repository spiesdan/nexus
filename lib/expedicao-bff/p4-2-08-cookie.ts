/**
 * Cookie `comprovante_pin` do tracking público P4.2-08 (§4.1.1).
 *
 * O comprovante opaco (256 bits base64url) devolvido por `verificar-pin` da
 * zona vive SÓ neste cookie `HttpOnly; Secure; SameSite=Lax;
 * Path=/public/tracking` (TTL ≤ 10 min, acompanhando `expira_em` da zona) —
 * nunca em JSON, log, localStorage ou HTML. O GET público o lê e o envia de
 * volta no corpo do `consultar`.
 */
export const P4208_COOKIE_COMPROVANTE = "comprovante_pin";
export const P4208_COOKIE_PATH = "/public/tracking";
export const P4208_COMPROVANTE_MAX_AGE = 600;
const COMPROVANTE_RE = /^[A-Za-z0-9._~-]{8,200}$/;

export function comprovantePinP4208Valido(valor: unknown): valor is string {
  return typeof valor === "string" && COMPROVANTE_RE.test(valor);
}

/** Segundos até `expira_em` (1..600); ausente/inválido → teto de 10 min. */
export function maxAgeComprovanteP4208(expiraEm: string | undefined | null): number {
  if (!expiraEm) return P4208_COMPROVANTE_MAX_AGE;
  const ms = Date.parse(expiraEm) - Date.now();
  if (!Number.isFinite(ms)) return P4208_COMPROVANTE_MAX_AGE;
  return Math.min(P4208_COMPROVANTE_MAX_AGE, Math.max(1, Math.floor(ms / 1000)));
}

export function montarSetCookieComprovanteP4208(
  comprovantePin: string,
  expiraEm: string | undefined | null,
): string {
  const valor = comprovantePinP4208Valido(comprovantePin) ? comprovantePin : "";
  return (
    `${P4208_COOKIE_COMPROVANTE}=${valor}; HttpOnly; Secure; SameSite=Lax; ` +
    `Path=${P4208_COOKIE_PATH}; Max-Age=${maxAgeComprovanteP4208(expiraEm)}`
  );
}

/** Lê um cookie do header `Cookie` (sem dependências de framework). */
export function lerCookieP4208(req: Request, nome: string): string | null {
  const bruto = req.headers.get("cookie");
  if (!bruto) return null;
  for (const parte of bruto.split(";")) {
    const i = parte.indexOf("=");
    if (i < 0) continue;
    if (parte.slice(0, i).trim() !== nome) continue;
    const valor = parte.slice(i + 1).trim();
    if (valor.length === 0 || valor.length > 512) return null;
    try {
      return decodeURIComponent(valor);
    } catch {
      return null;
    }
  }
  return null;
}
