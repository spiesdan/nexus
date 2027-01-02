/**
 * Item "Expedição" do menu do Nexus quando o console novo está ativo.
 *
 * Decisão do dono (02/01/2027, via CTO): o item do menu aponta para a zona
 * (`EXPEDICAO_CONSOLE_EMBER_URL`) quando `EXPEDICAO_CONSOLE_EMBER_ENABLED=true` **e** a
 * organização da sessão está em `EXPEDICAO_CONSOLE_EMBER_ORGS` — a mesma
 * regra/allowlist da porta do console Ember. Fora disso (flag desligada, org
 * fora da allowlist, URL ausente/inválida ou sem org/sessão) o item segue para
 * o fallback interno `/app/expedicao`, a tela antiga — que continua existindo
 * sem redirect (rollback seguro).
 *
 * O host da zona NUNCA é hardcoded (white-label/multi-tenant): vem da
 * configuração do servidor (`EXPEDICAO_CONSOLE_EMBER_URL`). Resolvido no servidor
 * (layout) e distribuído ao menu; o cliente recebe só a URL final ou o
 * fallback, nunca a flag/allowlist/org.
 */
import { env } from "@/lib/env";
import { HREF_EXPEDICAO_INTERNO } from "@/lib/navigation/registry";
import {
  allowlistConsoleEmber,
  portaConsoleEmberHabilitada,
} from "@/lib/expedicao-bff/console-ember-porta";

/** Fallback interno: tela antiga da Expedição (nunca redireciona). */
export const HREF_MENU_EXPEDICAO_PADRAO = HREF_EXPEDICAO_INTERNO;

export interface ConfigMenuExpedicao {
  /** `EXPEDICAO_CONSOLE_EMBER_ENABLED` (default: env do servidor). */
  habilitada?: string | null;
  /** `EXPEDICAO_CONSOLE_EMBER_ORGS` (default: env do servidor). */
  orgs?: string | null;
  /** `EXPEDICAO_CONSOLE_EMBER_URL` (default: env do servidor). */
  urlZona?: string | null;
}

/**
 * `true` somente com a flag ligada (`true`) E a organização da sessão na
 * allowlist (mesma normalização da porta: trim + minúsculas + UUID válido).
 * Sem sessão/org (`orgId` nulo/vazio) → `false`.
 */
export function consoleEmberAtivoParaOrg(
  orgId: string | null | undefined,
  config: ConfigMenuExpedicao = {},
): boolean {
  const habilitada =
    config.habilitada !== undefined ? config.habilitada : env.EXPEDICAO_CONSOLE_EMBER_ENABLED;
  if (!portaConsoleEmberHabilitada(habilitada)) return false;
  const alvo = (orgId ?? "").trim().toLowerCase();
  if (!alvo) return false;
  const orgs = config.orgs !== undefined ? config.orgs : env.EXPEDICAO_CONSOLE_EMBER_ORGS;
  return allowlistConsoleEmber(orgs).has(alvo);
}

/**
 * URL pública da zona, normalizada (sem barra final), ou `null` quando
 * ausente/inválida. Aceita só `https:`, sem usuário/senha, query ou
 * fragmento — qualquer outra coisa cai no fallback interno.
 */
export function urlDaZonaExpedicao(
  config: Pick<ConfigMenuExpedicao, "urlZona"> = {},
): string | null {
  const bruto = config.urlZona !== undefined ? config.urlZona : env.EXPEDICAO_CONSOLE_EMBER_URL;
  const valor = (bruto ?? "").trim();
  if (!valor || /[\s\u0000-\u001f]/.test(valor)) return null;
  try {
    const url = new URL(valor);
    if (url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    if (url.search || url.hash) return null;
    const caminho = url.pathname.replace(/\/+$/, "");
    return `${url.origin}${caminho}`;
  } catch {
    return null;
  }
}

/**
 * `href` do item "Expedição" no menu:
 * - flag ligada + org da sessão na allowlist + `EXPEDICAO_CONSOLE_EMBER_URL` válida →
 *   URL configurada da zona (ex.: `https://expedicao.exemplo.com`);
 * - caso contrário (flag off/ausente/inválida, org fora, sem sessão/org ou URL
 *   ausente/inválida) → `/app/expedicao`.
 */
export function hrefDoMenuExpedicao(
  orgId: string | null | undefined,
  config: ConfigMenuExpedicao = {},
): string {
  if (!consoleEmberAtivoParaOrg(orgId, config)) return HREF_MENU_EXPEDICAO_PADRAO;
  return urlDaZonaExpedicao(config) ?? HREF_MENU_EXPEDICAO_PADRAO;
}

/**
 * `href` do botão/link "Novo console" na tela antiga `/app/expedicao`:
 * mesma regra do item de menu — URL da zona somente com flag ligada + org da
 * sessão na allowlist + `EXPEDICAO_CONSOLE_EMBER_URL` válida; caso contrário
 * `null` (o botão não é renderizado e a tela antiga segue normal, sem
 * redirect). Resolvido no servidor; o cliente recebe só o href final ou null.
 */
export function hrefDoBotaoNovoConsole(
  orgId: string | null | undefined,
  config: ConfigMenuExpedicao = {},
): string | null {
  const href = hrefDoMenuExpedicao(orgId, config);
  return href === HREF_MENU_EXPEDICAO_PADRAO ? null : href;
}
