/**
 * P4.2-08 UI — dicionário PT-BR da página pública de tracking (D-9 fechado
 * com Design em 2027-01-01) e validações de apresentação da marca.
 *
 * Puro e sem DOM: a página pública é HTML estático montado no servidor
 * (ADV-PUB-07/08, sem scripts e sem payload RSC). Nada aqui inventa texto
 * legal (L4/L6): `controlador`/`dpo`/`politica` e o aviso de provas só
 * aparecem quando o servidor os enviar.
 */

import { logoDoConsole } from "@/lib/expedicao-bff/console-marca";

export const STATUS_PUBLICO_ROTULOS: Readonly<Record<string, string>> = {
  preparando: "Em preparação",
  em_rota: "Em rota",
  entregue: "Entregue",
  cancelado: "Cancelado",
};

export const EVENTOS_PUBLICOS_APROVADOS: readonly string[] = [
  "Pedido criado",
  "Saiu para entrega",
  "Tentativa de entrega registrada",
  "Entrega concluída",
  "Pedido cancelado",
];

export const INSTRUCOES_PUBLICAS: Readonly<Record<string, string>> = {
  entrega_em_rota: "Seu pedido está em rota de entrega.",
  preparando: "Seu pedido está em preparação.",
  entrega_concluida: "Seu pedido foi entregue.",
  pedido_cancelado: "Seu pedido foi cancelado.",
};

export const PROVAS_PUBLICAS_ROTULOS: Readonly<Record<string, string>> = {
  foto_entrega: "Foto da entrega",
  assinatura: "Assinatura da entrega",
};

export type StatusPublico = "preparando" | "em_rota" | "entregue" | "cancelado";

/**
 * Renderiza o rótulo pelo `status` (mapa fechado). `status_rotulo` do
 * servidor só é aceito quando é exatamente o literal aprovado daquele status;
 * qualquer outro valor é ignorado (nunca texto arbitrário do servidor).
 * Status desconhecido/ausente → `null` (o chamador responde o 404 uniforme).
 */
export function rotuloStatusPublico(status: unknown, statusRotulo?: unknown): string | null {
  const chave = typeof status === "string" ? status : "";
  if (!Object.prototype.hasOwnProperty.call(STATUS_PUBLICO_ROTULOS, chave)) return null;
  const esperado = STATUS_PUBLICO_ROTULOS[chave];
  if (typeof esperado !== "string") return null;
  if (typeof statusRotulo === "string" && statusRotulo.trim() === esperado) return esperado;
  return esperado;
}

/** Instruções: pelo `codigo` quando conhecido; texto escapado se desconhecido; nunca o slug. */
export function instrucoesPublicas(lista: unknown): Array<{ texto: string }> {
  if (!Array.isArray(lista)) return [];
  const saida: Array<{ texto: string }> = [];
  for (const item of lista) {
    if (!item || typeof item !== "object") continue;
    const registro = item as Record<string, unknown>;
    const codigo = typeof registro.codigo === "string" ? registro.codigo : "";
    const fixa = INSTRUCOES_PUBLICAS[codigo];
    if (typeof fixa === "string") {
      saida.push({ texto: fixa });
      continue;
    }
    const texto = typeof registro.texto === "string" ? registro.texto.trim() : "";
    if (texto) saida.push({ texto });
  }
  return saida;
}

/** Eventos: descrição vazia omitida; texto preservado (escapado no render); até 50. */
export function eventosPublicos(
  lista: unknown,
): Array<{ descricao: string; criado_em: string | null }> {
  if (!Array.isArray(lista)) return [];
  const saida: Array<{ descricao: string; criado_em: string | null }> = [];
  for (const item of lista) {
    if (!item || typeof item !== "object") continue;
    const registro = item as Record<string, unknown>;
    const descricao =
      typeof registro.descricao === "string" ? registro.descricao.trim().slice(0, 240) : "";
    if (!descricao) continue;
    const criadoEm = typeof registro.criado_em === "string" ? registro.criado_em : null;
    saida.push({ descricao, criado_em: criadoEm });
    if (saida.length >= 50) break;
  }
  return saida;
}

export type ProvaPublica = {
  readonly rotulo: string;
  readonly url_assinada: string;
};

/** Comprovantes: só tipos conhecidos e URL https/http(s) ou relativa; tipo desconhecido omitido. */
export function provasPublicas(lista: unknown): ProvaPublica[] {
  if (!Array.isArray(lista)) return [];
  const saida: ProvaPublica[] = [];
  for (const item of lista) {
    if (!item || typeof item !== "object") continue;
    const registro = item as Record<string, unknown>;
    const tipo = typeof registro.tipo === "string" ? registro.tipo : "";
    const rotulo = PROVAS_PUBLICAS_ROTULOS[tipo];
    if (typeof rotulo !== "string") continue;
    const url = typeof registro.url_assinada === "string" ? registro.url_assinada.trim() : "";
    if (!urlSegura(url)) continue;
    saida.push({ rotulo, url_assinada: url });
  }
  return saida;
}

/**
 * Logo: mesma allowlist do console (`logoDoConsole`) — caminho same-origin
 * (`/...`, nunca `//`/`..`/encoded) ou https do próprio Storage sob o bucket
 * público de logos (`brand-logos`). Host arbitrário, `data:` e outros esquemas
 * são descartados: `<img>` externo vazaria IP/referrer do visitante.
 */
export function urlLogoPublica(url: unknown, baseStorage?: string): string | null {
  if (typeof url !== "string") return null;
  const texto = url.trim();
  if (!texto || texto.length > 500) return null;
  if (/^data:/i.test(texto)) return null;
  return logoDoConsole(texto, baseStorage);
}

/** Cor da marca: somente `#RRGGBB`; usada só como acento, nunca como cor de texto. */
export function corPrimariaValida(cor: unknown): string | null {
  return typeof cor === "string" && /^#[0-9a-fA-F]{6}$/.test(cor.trim()) ? cor.trim() : null;
}

/** URL de política/termos: caminho same-origin ou https. */
export function urlInstitucional(url: unknown): string | null {
  if (typeof url !== "string") return null;
  const texto = url.trim();
  if (!texto || texto.length > 500) return null;
  if (/[\s"'<>\\]/.test(texto)) return null;
  if (texto.startsWith("/") && !texto.startsWith("//") && !texto.includes("..")) return texto;
  if (/^https?:\/\/[A-Za-z0-9.-]+(\/[^\s"'<>\\]*)?$/.test(texto)) return texto;
  return null;
}

function urlSegura(url: string): boolean {
  if (!url || url.length > 2000) return false;
  if (/[\s"'<>\\]/.test(url)) return false;
  return (
    /^https?:\/\//.test(url) ||
    (url.startsWith("/") && !url.startsWith("//") && !url.includes(".."))
  );
}
