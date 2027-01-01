import type { FontePublica } from "@/lib/expedicao-bff/fonte-publica";
import type { InspecaoPublica, TrackingPublico } from "@/lib/expedicao-bff/publico";
import { tagDeIdioma } from "@/lib/i18n/datas";
import { IDIOMA_PADRAO } from "@/lib/i18n/idiomas";
import type { ControladorPublico } from "@/lib/legal/controlador";
import { FUSO_PADRAO } from "@/lib/tempo/fusos";

/**
 * PÁGINAS PÚBLICAS DA EXPEDIÇÃO SEM FLIGHT PAYLOAD (ADV-PUB-07/08).
 *
 * Antes estas rotas eram `page.tsx` do App Router. O Next embute no HTML o
 * payload RSC (flight) com a URL canônica da requisição — e a URL carrega o
 * token (query no tracking, segmento no path da inspeção). Resultado medido no
 * b6: o token aparecia 2× no corpo, mesmo sem a página imprimi-lo.
 *
 * Aqui o GET responde um documento HTML estático montado em string no route
 * handler: sem React Server Components, sem payload de voo, sem scripts e sem
 * `react-dom/server` (proibido no build do Next dentro de rota). O token entra
 * apenas na chamada ao helper e nunca é serializado na resposta; toda string
 * dinâmica é escapada. A 404 é uma constante idêntica para qualquer
 * número/token/motivo.
 */

export const HEADERS_HTML_PUBLICO = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "private, no-store",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-robots-tag": "noindex, nofollow",
} as const;

const CSS_PUBLICO = `
:root{color-scheme:dark;--pb-bg:#0a0a0a;--pb-surface:#171717;--pb-text:#fafafa;--pb-muted:#a1a1a1;--pb-border:rgba(255,255,255,.10);--pb-ring:#737373}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;min-height:100dvh;background:var(--pb-bg);color:var(--pb-text);font-family:Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:16px;line-height:1.5;-webkit-font-smoothing:antialiased}
.publico-pagina{min-height:100dvh;padding:1.5rem 1rem}
.publico-conteudo{width:100%;max-width:42rem;margin:0 auto;display:flex;flex-direction:column;gap:1.5rem}
.publico-cabecalho{display:flex;flex-direction:column;gap:.5rem}
.publico-sobretitulo{margin:0;font-size:.75rem;font-weight:500;letter-spacing:.025em;text-transform:uppercase;color:var(--pb-muted)}
.publico-titulo{margin:0;font-size:1.5rem;line-height:2rem;font-weight:500;letter-spacing:-.025em}
.publico-subtitulo{margin:0;font-size:.875rem;color:var(--pb-muted);overflow-wrap:anywhere}
.publico-status{font-weight:500;color:var(--pb-text)}
.publico-cartao{display:flex;flex-direction:column;gap:.75rem;border:1px solid var(--pb-border);border-radius:.75rem;background:var(--pb-surface);padding:1.25rem}
.publico-secao-titulo{margin:0;font-size:1rem;font-weight:500}
.publico-vazio{margin:0;font-size:.875rem;color:var(--pb-muted)}
.publico-eventos{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:1rem}
.publico-evento{display:flex;flex-direction:column;gap:.25rem;border-left:2px solid var(--pb-border);padding-left:.75rem}
.publico-evento-descricao{margin:0;font-size:.875rem;font-weight:500;overflow-wrap:anywhere}
.publico-evento-data{margin:0;font-size:.75rem;color:var(--pb-muted)}
.publico-rodape{display:flex;flex-direction:column;gap:.5rem;border-top:1px solid var(--pb-border);padding-top:1rem;font-size:.75rem;color:var(--pb-muted)}
.publico-rodape p{margin:0;overflow-wrap:anywhere}
.publico-rodape strong{font-weight:500;color:var(--pb-text)}
.publico-rodape-links{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:.25rem .75rem}
.publico-link,.publico-link-texto{display:inline-flex;align-items:center;justify-content:center;min-height:2.75rem;padding:0 .25rem}
.publico-link{color:inherit;text-decoration:underline;text-underline-offset:4px}
.publico-link:hover{color:var(--pb-text)}
a:focus-visible{outline:2px solid var(--pb-ring);outline-offset:2px}
@media (min-width:640px){.publico-pagina{padding:2.5rem 1.5rem}}
`;

function escaparHtml(texto: string): string {
  return texto
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function documentoPublico(titulo: string, corpoHtml: string): string {
  return `<!doctype html><html lang="pt-BR" data-theme="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><meta name="referrer" content="no-referrer"><title>${escaparHtml(titulo)}</title><link rel="icon" href="/icon"><style>${CSS_PUBLICO}</style></head><body>${corpoHtml}</body></html>`;
}

function formatarDataHora(iso: string | null): string {
  if (!iso) return "Não informado";
  const data = new Date(iso);
  if (Number.isNaN(data.getTime())) return "Não informado";
  return new Intl.DateTimeFormat(tagDeIdioma(IDIOMA_PADRAO), {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: FUSO_PADRAO,
  }).format(data);
}

function rodapeHtml({
  fonte,
  controlador,
}: {
  readonly fonte: FontePublica | null;
  readonly controlador: Pick<
    ControladorPublico,
    "name" | "cnpj" | "dpo_email" | "contact_channel"
  >;
}): string {
  const contatoPrivacidade = controlador.dpo_email ?? controlador.contact_channel ?? null;
  const nome = escaparHtml(controlador.name ?? "Não configurado");
  const cnpj = controlador.cnpj ? ` · CNPJ ${escaparHtml(controlador.cnpj)}` : "";
  const privacidade = contatoPrivacidade
    ? ` · Privacidade: ${escaparHtml(contatoPrivacidade)}`
    : "";
  const fonteHtml = fonte
    ? `<a href="${escaparHtml(fonte.url)}" target="_blank" rel="noopener noreferrer" class="publico-link">Código-fonte (AGPL)</a>`
    : `<span class="publico-link-texto">Código-fonte (AGPL): Não configurado</span>`;
  return `<footer aria-label="Informações legais" class="publico-rodape" data-testid="rodape-publico"><p><strong>Controlador / operador:</strong> ${nome}${cnpj}${privacidade}</p><p class="publico-rodape-links"><a href="/ajuda/sobre" class="publico-link">Sobre e licenças</a>${fonteHtml}</p><p class="publico-rodape-links"><a href="/legal/privacy" class="publico-link">Política de Privacidade</a><a href="/legal/terms" class="publico-link">Termos de Uso</a></p></footer>`;
}

export function paginaTrackingPublica({
  tracking,
  marcaNome,
  fonte,
  controlador,
}: {
  readonly tracking: TrackingPublico;
  readonly marcaNome: string;
  readonly fonte: FontePublica | null;
  readonly controlador: Pick<
    ControladorPublico,
    "name" | "cnpj" | "dpo_email" | "contact_channel"
  >;
}): string {
  // P4.2-08 §4.2/§4.3: `status_rotulo`/`instrucoes` vêm da zona (allowlist) e
  // são só texto controlado; marca white-label usa `tracking.marca.nome`
  // quando presente (fallback `marcaDaSaida` no chamador). O restante do HTML
  // segue o mínimo garantido `TrackingPublico` — sem PII/GPS/ids.
  const eventos =
    tracking.eventos.length === 0
      ? `<p class="publico-vazio">Nenhum evento registrado ainda.</p>`
      : `<ol class="publico-eventos">${tracking.eventos
          .map(
            (evento) =>
              `<li class="publico-evento"><p class="publico-evento-descricao">${escaparHtml(evento.descricao)}</p><p class="publico-evento-data">${formatarDataHora(evento.criado_em)}</p></li>`,
          )
          .join("")}</ol>`;
  const corpo = `<main id="conteudo" class="publico-pagina"><div class="publico-conteudo"><header class="publico-cabecalho"><p class="publico-sobretitulo">${escaparHtml(marcaNome)} · Acompanhamento público</p><h1 class="publico-titulo">Carga ${escaparHtml(tracking.numero)}</h1><p class="publico-subtitulo"><span class="publico-status">${escaparHtml(tracking.status)}</span> · Atualizado em ${formatarDataHora(tracking.atualizado_em)}</p></header><section aria-labelledby="andamento-titulo" class="publico-cartao"><h2 id="andamento-titulo" class="publico-secao-titulo">Andamento</h2>${eventos}</section>${rodapeHtml({ fonte, controlador })}</div></main>`;
  return documentoPublico(`Acompanhamento da carga · ${marcaNome}`, corpo);
}

export function paginaInspecaoPublica({
  inspecao,
  marcaNome,
  fonte,
  controlador,
}: {
  readonly inspecao: InspecaoPublica;
  readonly marcaNome: string;
  readonly fonte: FontePublica | null;
  readonly controlador: Pick<
    ControladorPublico,
    "name" | "cnpj" | "dpo_email" | "contact_channel"
  >;
}): string {
  const resposta = inspecao.pode_responder
    ? "Este formulário está aberto para resposta por este link."
    : "Este formulário não está mais aceitando respostas.";
  const corpo = `<main id="conteudo" class="publico-pagina"><div class="publico-conteudo"><header class="publico-cabecalho"><p class="publico-sobretitulo">${escaparHtml(marcaNome)} · Inspeção pública</p><h1 class="publico-titulo">${escaparHtml(inspecao.formulario.titulo)}</h1><p class="publico-subtitulo">${escaparHtml(inspecao.formulario.descricao)}</p></header><section aria-labelledby="resposta-titulo" class="publico-cartao"><h2 id="resposta-titulo" class="publico-secao-titulo">Resposta</h2><p class="publico-subtitulo">${resposta}</p></section>${rodapeHtml({ fonte, controlador })}</div></main>`;
  return documentoPublico(`Inspeção pública · ${marcaNome}`, corpo);
}

const CORPO_NAO_ENCONTRADO = `<main id="conteudo" class="publico-pagina"><div class="publico-conteudo"><header class="publico-cabecalho"><p class="publico-sobretitulo">404</p><h1 class="publico-titulo">Não encontrado</h1><p class="publico-subtitulo">Este link não existe, expirou ou não está disponível.</p></header></div></main>`;

const PAGINA_NAO_ENCONTRADA = documentoPublico("Não encontrado", CORPO_NAO_ENCONTRADO);

/** 404 uniforme: constante idêntica para qualquer número, token ou motivo. */
export function paginaNaoEncontradaPublica(): string {
  return PAGINA_NAO_ENCONTRADA;
}

const CORPO_INDISPONIVEL = `<main id="conteudo" class="publico-pagina"><div class="publico-conteudo"><header class="publico-cabecalho"><p class="publico-sobretitulo">503</p><h1 class="publico-titulo">Temporariamente indisponível</h1><p class="publico-subtitulo">Não foi possível consultar o rastreio agora. Tente novamente em instantes.</p></header></div></main>`;

const PAGINA_INDISPONIVEL = documentoPublico("Temporariamente indisponível", CORPO_INDISPONIVEL);

/** 503 uniforme fail-closed (sem número, token, motivo ou detalhe interno). */
export function paginaIndisponivelPublica(): string {
  return PAGINA_INDISPONIVEL;
}
