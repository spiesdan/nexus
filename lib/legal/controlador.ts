/**
 * Controlador público da instalação para pré-login e páginas legais.
 *
 * O config do app motorista é público e sem tenant: a fonte é o OPERADOR da
 * instalação, identificado por env (nunca dados de outra organização). Após o
 * login, vale o controlador da organização do token. `dpo_email` é obrigatório;
 * a única exceção é agente de pequeno porte declarado (LGPD art. 41 §3º;
 * Res. CD/ANPD 18/2024), que precisa de canal de contato.
 */
import { env } from "@/lib/env";

export interface ControladorPublico {
  name: string | null;
  cnpj?: string | null;
  privacy_url: string;
  /** Alias de leitura para consumidores que usam o nome completo do campo. */
  privacy_policy_url: string;
  terms_url: string;
  dpo_email: string | null;
  dpo_name?: string | null;
  contact_channel?: string | null;
  support_url?: string | null;
}

function urlOuPadrao(valor: string, padrao: string): string {
  const texto = valor.trim();
  if (!texto) return padrao;
  try {
    const url = new URL(texto);
    return url.protocol === "https:" || url.protocol === "http:" ? texto : padrao;
  } catch {
    return padrao;
  }
}

export function controladorDaInstalacao(): ControladorPublico {
  const base = env.NEXT_PUBLIC_APP_URL.replace(/\/+$/, "");
  const pequenoPorte = env.LGPD_SMALL_AGENT_DECLARED === "true";
  const canal = env.LGPD_CONTROLLER_CONTACT_CHANNEL.trim();
  const dpoEmail = env.LGPD_DPO_EMAIL.trim();
  const dpoNome = env.LGPD_DPO_NAME.trim();
  const cnpj = env.LGPD_CONTROLLER_CNPJ.trim();
  const suporte = env.LGPD_SUPPORT_URL.trim();
  const privacyUrl = urlOuPadrao(env.LGPD_PRIVACY_URL, `${base}/legal/privacy`);
  const termsUrl = urlOuPadrao(env.LGPD_TERMS_URL, `${base}/legal/terms`);
  return {
    name: env.LGPD_CONTROLLER_NAME.trim() || null,
    ...(cnpj ? { cnpj } : {}),
    privacy_url: privacyUrl,
    privacy_policy_url: privacyUrl,
    terms_url: termsUrl,
    dpo_email: dpoEmail || null,
    ...(dpoNome ? { dpo_name: dpoNome } : {}),
    ...(pequenoPorte && canal ? { contact_channel: canal } : {}),
    ...(suporte ? { support_url: suporte } : {}),
  };
}

/** Completo para produção: nome + política/termos + DPO ou canal de pequeno porte. */
export function controladorDaInstalacaoCompleto(c: ControladorPublico): boolean {
  const temContato = Boolean(c.dpo_email) || Boolean(c.contact_channel);
  return Boolean(c.name) && Boolean(c.privacy_url) && Boolean(c.terms_url) && temContato && (c.contact_channel ? env.LGPD_SMALL_AGENT_DECLARED === "true" : true);
}
