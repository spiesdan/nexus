import type { FontePublica } from "@/lib/expedicao-bff/fonte-publica";
import type { InspecaoPublica, TrackingPublico } from "@/lib/expedicao-bff/publico";
import { tagDeIdioma } from "@/lib/i18n/datas";
import { IDIOMA_PADRAO } from "@/lib/i18n/idiomas";
import type { ControladorPublico } from "@/lib/legal/controlador";
import { FUSO_PADRAO } from "@/lib/tempo/fusos";

import {
  corPrimariaValida,
  eventosPublicos,
  instrucoesPublicas,
  provasPublicas,
  rotuloStatusPublico,
  urlInstitucional,
  urlLogoPublica,
} from "./publico-texto";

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
 *
 * P4.2-08 (D-9 fechado com Design em 2027-01-01): status público pelo mapa
 * fechado (nunca o slug cru), extras opcionais só quando vêm do servidor,
 * marca white-label com fallback da instalação, rodapé legal literal, PIN em
 * form POST same-origin (`action=""`, sem JS — o `?token=` permanece na query)
 * e atualização manual pelo link "Atualizar" (sem refresh automático, sem JS), conforme
 * o Adendo 2 ao D-9 (2027-01-01).
 */

export const HEADERS_HTML_PUBLICO = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "private, no-store",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-robots-tag": "noindex, nofollow",
} as const;

const CSS_PUBLICO = `
:root{color-scheme:dark;--pb-bg:#0a0a0a;--pb-surface:#171717;--pb-text:#fafafa;--pb-muted:#a1a1a1;--pb-border:rgba(255,255,255,.10);--pb-ring:#737373;--pb-accent:var(--pb-border)}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;min-height:100dvh;background:var(--pb-bg);color:var(--pb-text);font-family:Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:16px;line-height:1.5;-webkit-font-smoothing:antialiased}
.publico-pagina{min-height:100dvh;padding:1.5rem 1rem}
.publico-conteudo{width:100%;max-width:42rem;margin:0 auto;display:flex;flex-direction:column;gap:1.5rem;border-top:3px solid var(--pb-accent);padding-top:1rem}
.publico-cabecalho{display:flex;flex-direction:column;gap:.5rem}
.publico-marca{margin:0}
.publico-logo{display:block;height:30px;width:auto;max-width:14rem;object-fit:contain}
.publico-sobretitulo{margin:0;font-size:.75rem;font-weight:500;letter-spacing:.025em;text-transform:uppercase;color:var(--pb-muted)}
.publico-titulo{margin:0;font-size:1.5rem;line-height:2rem;font-weight:500;letter-spacing:-.025em;overflow-wrap:anywhere}
.publico-subtitulo{margin:0;font-size:.875rem;color:var(--pb-muted);overflow-wrap:anywhere}
.publico-status{font-weight:500;color:var(--pb-text)}
.publico-validade,.publico-janela{margin:0;font-size:.8125rem;color:var(--pb-muted);overflow-wrap:anywhere}
.publico-acoes{margin:0;display:flex;flex-wrap:wrap;gap:.25rem .75rem}
.publico-cartao{display:flex;flex-direction:column;gap:.75rem;border:1px solid var(--pb-border);border-radius:.75rem;background:var(--pb-surface);padding:1.25rem}
.publico-secao-titulo{margin:0;font-size:1rem;font-weight:500}
.publico-vazio{margin:0;font-size:.875rem;color:var(--pb-muted)}
.publico-instrucoes{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:.5rem}
.publico-instrucao{margin:0;font-size:.875rem;font-weight:500;overflow-wrap:anywhere}
.publico-eventos{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:1rem}
.publico-evento{display:flex;flex-direction:column;gap:.25rem;border-left:2px solid var(--pb-border);padding-left:.75rem}
.publico-evento-descricao{margin:0;font-size:.875rem;font-weight:500;overflow-wrap:anywhere}
.publico-evento-data{margin:0;font-size:.75rem;color:var(--pb-muted)}
.publico-provas{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:.75rem}
.publico-prova{display:flex;flex-direction:column;align-items:flex-start;gap:.25rem;border:1px solid var(--pb-border);border-radius:.5rem;padding:.75rem;border-left:3px solid var(--pb-accent)}
.publico-prova-tipo{margin:0;font-size:.875rem;font-weight:500;overflow-wrap:anywhere}
.publico-prova-aviso{margin:0;font-size:.75rem;color:var(--pb-muted)}
.publico-prova-link{font-size:.875rem}
.publico-form{display:flex;flex-direction:column;align-items:flex-start;gap:.75rem;max-width:22rem;width:100%}
.publico-form .publico-input{width:auto;min-width:18rem;max-width:100%}
.publico-form .publico-botao{width:auto}
.publico-campo{display:flex;flex-direction:column;gap:.25rem;width:100%}
.publico-campo label{font-size:.875rem;font-weight:500;color:var(--pb-text)}
.publico-input{width:100%;min-height:2.75rem;padding:.5rem .75rem;border:1px solid var(--pb-border);border-radius:.5rem;background:var(--pb-bg);color:var(--pb-text);font:inherit;font-size:1rem}
.publico-input:focus-visible,.publico-botao:focus-visible{outline:2px solid var(--pb-ring);outline-offset:2px}
.publico-dica{margin:0;font-size:.75rem;color:var(--pb-muted)}
.publico-botao{display:inline-flex;align-items:center;justify-content:center;min-height:2.75rem;padding:.5rem 1rem;border:1px solid var(--pb-accent);border-radius:.5rem;background:var(--pb-surface);color:var(--pb-text);font:inherit;font-size:.875rem;font-weight:600;cursor:pointer;text-decoration:none}
.publico-botao:hover{background:var(--pb-bg)}
.publico-rodape{display:flex;flex-direction:column;gap:.5rem;border-top:1px solid var(--pb-border);padding-top:1rem;font-size:.75rem;color:var(--pb-muted)}
.publico-rodape p{margin:0;overflow-wrap:anywhere}
.publico-rodape strong{font-weight:500;color:var(--pb-text)}
.publico-rodape-legal{margin:0;font-size:.75rem;color:var(--pb-muted);overflow-wrap:anywhere;white-space:pre-line}
.publico-rodape-links{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:.25rem .75rem}
.publico-link,.publico-link-texto{display:inline-flex;align-items:center;justify-content:center;min-height:2.75rem;padding:0 .25rem}
.publico-link{color:inherit;text-decoration:underline;text-underline-offset:4px}
.publico-link:hover{color:var(--pb-text)}
a:focus-visible{outline:2px solid var(--pb-ring);outline-offset:2px}
@media (max-width:639px){.publico-form{max-width:none}.publico-form .publico-input,.publico-form .publico-botao{width:100%;min-width:0}}
@media (min-width:640px){.publico-pagina{padding:2.5rem 1.5rem}}
`;

type TrackingComExtras = TrackingPublico & {
  readonly status_rotulo?: string;
  readonly expira_em?: string | null;
  readonly janela?: { readonly inicio?: string | null; readonly fim?: string | null } | null;
  readonly instrucoes?: ReadonlyArray<{ codigo?: string; texto?: string }>;
  readonly provas?: unknown;
  readonly marca?: {
    readonly nome?: string;
    readonly logo_url?: string | null;
    readonly cor_primaria?: string | null;
    readonly rodape_legal?: string;
  };
  readonly controlador?: string;
  readonly dpo?: string;
  readonly politica?: string;
};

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

function isoValido(iso: unknown): iso is string {
  return typeof iso === "string" && iso.trim().length > 0 && !Number.isNaN(new Date(iso).getTime());
}

function textoNaoVazio(valor: unknown): string {
  return typeof valor === "string" ? valor.trim() : "";
}

function rodapeHtml({
  fonte,
  controlador,
  rodapeLegal = "",
  controladorRastreio = "",
  dpo = "",
  politica = "",
}: {
  readonly fonte: FontePublica | null;
  readonly controlador: Pick<ControladorPublico, "name" | "cnpj" | "dpo_email" | "contact_channel">;
  readonly rodapeLegal?: string;
  readonly controladorRastreio?: string;
  readonly dpo?: string;
  readonly politica?: string;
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
  const legal = rodapeLegal.trim();
  const rodapeLegalHtml = legal
    ? `<p class="publico-rodape-legal" data-testid="rodape-legal-marca">${escaparHtml(legal)}</p>`
    : "";
  const condicionais: string[] = [];
  const controladorTexto = textoNaoVazio(controladorRastreio);
  if (controladorTexto)
    condicionais.push(`<p><strong>Controlador:</strong> ${escaparHtml(controladorTexto)}</p>`);
  const dpoTexto = textoNaoVazio(dpo);
  if (dpoTexto)
    condicionais.push(
      `<p><strong>Encarregado de dados (DPO):</strong> ${escaparHtml(dpoTexto)}</p>`,
    );
  const politicaUrl = urlInstitucional(politica);
  if (politicaUrl) {
    condicionais.push(
      `<p><a href="${escaparHtml(politicaUrl)}" class="publico-link">Política de Privacidade</a></p>`,
    );
  }
  return `<footer aria-label="Informações legais" class="publico-rodape" data-testid="rodape-publico">${rodapeLegalHtml}${condicionais.join("")}<p><strong>Controlador / operador:</strong> ${nome}${cnpj}${privacidade}</p><p class="publico-rodape-links"><a href="/ajuda/sobre" class="publico-link">Sobre e licenças</a>${fonteHtml}</p><p class="publico-rodape-links"><a href="/legal/privacy" class="publico-link">Política de Privacidade</a><a href="/legal/terms" class="publico-link">Termos de Uso</a></p></footer>`;
}

function listaInstrucoesHtml(instrucoes: ReadonlyArray<{ texto: string }>): string {
  if (instrucoes.length === 0) return "";
  return `<ul class="publico-instrucoes" data-testid="publico-instrucoes">${instrucoes
    .map((instrucao) => `<li class="publico-instrucao">${escaparHtml(instrucao.texto)}</li>`)
    .join("")}</ul>`;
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
  readonly controlador: Pick<ControladorPublico, "name" | "cnpj" | "dpo_email" | "contact_channel">;
}): string {
  const dados = tracking as TrackingComExtras;
  const statusRotulo = rotuloStatusPublico(dados.status, dados.status_rotulo);
  if (!statusRotulo) return paginaTrackingNaoEncontradaPublica();

  const marca = dados.marca;
  const nomeMarca = textoNaoVazio(marca?.nome) || marcaNome;
  const logo = urlLogoPublica(marca?.logo_url);
  const cor = corPrimariaValida(marca?.cor_primaria);
  const rodapeLegal = textoNaoVazio(marca?.rodape_legal);
  const estiloAcento = cor ? ` style="--pb-accent:${cor}"` : "";

  const logoHtml = logo
    ? `<div class="publico-marca"><img class="publico-logo" src="${escaparHtml(logo)}" alt="${escaparHtml(nomeMarca)}"></div>`
    : "";
  const expira = isoValido(dados.expira_em)
    ? `<p class="publico-validade" data-testid="publico-validade">Este link é válido até ${formatarDataHora(dados.expira_em)}.</p>`
    : "";
  const janelaInicio = dados.janela?.inicio;
  const janelaFim = dados.janela?.fim;
  const janela =
    isoValido(janelaInicio) && isoValido(janelaFim)
      ? `<p class="publico-janela" data-testid="publico-janela">Janela prevista: ${formatarDataHora(janelaInicio)} a ${formatarDataHora(janelaFim)}</p>`
      : "";

  const instrucoes = instrucoesPublicas(dados.instrucoes);
  const instrucoesHtml = listaInstrucoesHtml(instrucoes);
  const eventos = eventosPublicos(dados.eventos);
  const eventosHtml =
    eventos.length === 0
      ? `<p class="publico-vazio">Nenhum evento registrado ainda.</p>`
      : `<ol class="publico-eventos" data-testid="publico-eventos">${eventos
          .map(
            (evento) =>
              `<li class="publico-evento"><p class="publico-evento-descricao">${escaparHtml(evento.descricao)}</p><p class="publico-evento-data">${formatarDataHora(evento.criado_em)}</p></li>`,
          )
          .join("")}</ol>`;

  const provas = provasPublicas(dados.provas);
  const provasHtml =
    provas.length === 0
      ? ""
      : `<section aria-labelledby="comprovantes-titulo" class="publico-cartao" data-testid="publico-comprovantes"><h2 id="comprovantes-titulo" class="publico-secao-titulo">Comprovantes de entrega</h2><ul class="publico-provas">${provas
          .map(
            (prova) =>
              `<li class="publico-prova"><p class="publico-prova-tipo">${escaparHtml(prova.rotulo)}</p><a href="${escaparHtml(prova.url_assinada)}" target="_blank" rel="noopener noreferrer" class="publico-link publico-prova-link">Ver comprovante</a><p class="publico-prova-aviso">Disponível por poucos minutos.</p></li>`,
          )
          .join("")}</ul></section>`;

  const corpo = `<main id="conteudo" class="publico-pagina" data-testid="pagina-tracking"><div class="publico-conteudo"${estiloAcento}><header class="publico-cabecalho">${logoHtml}<p class="publico-sobretitulo">${escaparHtml(nomeMarca)} · Acompanhamento público</p><h1 class="publico-titulo">Carga ${escaparHtml(dados.numero)}</h1><p class="publico-subtitulo"><span class="publico-status" data-testid="publico-status">${escaparHtml(statusRotulo)}</span> · Atualizado em ${formatarDataHora(dados.atualizado_em)}</p><p class="publico-acoes"><a href="" class="publico-link" data-testid="publico-atualizar">Atualizar</a></p>${expira}</header><section aria-labelledby="andamento-titulo" class="publico-cartao"><h2 id="andamento-titulo" class="publico-secao-titulo">Andamento</h2>${janela}${instrucoesHtml}${eventosHtml}</section>${provasHtml}${rodapeHtml(
    {
      fonte,
      controlador,
      rodapeLegal,
      controladorRastreio: textoNaoVazio(dados.controlador),
      dpo: textoNaoVazio(dados.dpo),
      politica: textoNaoVazio(dados.politica),
    },
  )}</div></main>`;
  // Atualização sem script: o link "Atualizar" recarrega o próprio URL (com
  // ?token= na query). O refresh automático foi descartado porque o axe-core
  // o reprova e o D-9 admite o link "Atualizar" como alternativa sem JS.
  return documentoPublico(`Acompanhamento da carga · ${nomeMarca}`, corpo);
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
  readonly controlador: Pick<ControladorPublico, "name" | "cnpj" | "dpo_email" | "contact_channel">;
}): string {
  const resposta = inspecao.pode_responder
    ? "Este formulário está aberto para resposta por este link."
    : "Este formulário não está mais aceitando respostas.";
  const corpo = `<main id="conteudo" class="publico-pagina"><div class="publico-conteudo"><header class="publico-cabecalho"><p class="publico-sobretitulo">${escaparHtml(marcaNome)} · Inspeção pública</p><h1 class="publico-titulo">${escaparHtml(inspecao.formulario.titulo)}</h1><p class="publico-subtitulo">${escaparHtml(inspecao.formulario.descricao)}</p></header><section aria-labelledby="resposta-titulo" class="publico-cartao"><h2 id="resposta-titulo" class="publico-secao-titulo">Resposta</h2><p class="publico-subtitulo">${resposta}</p></section>${rodapeHtml({ fonte, controlador })}</div></main>`;
  return documentoPublico(`Inspeção pública · ${marcaNome}`, corpo);
}

const CORPO_NAO_ENCONTRADO = `<main id="conteudo" class="publico-pagina"><div class="publico-conteudo"><header class="publico-cabecalho"><p class="publico-sobretitulo">404</p><h1 class="publico-titulo">Não encontrado</h1><p class="publico-subtitulo">Este link não existe, expirou ou não está disponível.</p></header></div></main>`;

const PAGINA_NAO_ENCONTRADA = documentoPublico("Não encontrado", CORPO_NAO_ENCONTRADO);

/** 404 uniforme: constante idêntica para qualquer número, token ou motivo (inspeção e fallback). */
export function paginaNaoEncontradaPublica(): string {
  return PAGINA_NAO_ENCONTRADA;
}

const CORPO_TRACKING_NAO_ENCONTRADO = `<main id="conteudo" class="publico-pagina" data-testid="pagina-tracking-404"><div class="publico-conteudo"><header class="publico-cabecalho"><p class="publico-sobretitulo">404</p><h1 class="publico-titulo">Não encontrado</h1><p class="publico-subtitulo">Este link não existe, expirou ou não está disponível.</p></header><section class="publico-cartao" aria-labelledby="titulo-acesso"><h2 class="publico-secao-titulo" id="titulo-acesso">Acompanhamento da carga</h2><p>Informe o PIN de 6 dígitos que acompanha o link de rastreio.</p><form class="publico-form" method="post" action="" data-testid="publico-pin-form"><div class="publico-campo"><label for="pin">PIN</label><input id="pin" name="pin" class="publico-input" type="password" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" required autocapitalize="off" spellcheck="false" aria-describedby="pin-dica"><p id="pin-dica" class="publico-dica">6 dígitos numéricos.</p></div><button type="submit" class="publico-botao">Acessar rastreio</button></form></section></div></main>`;

const PAGINA_TRACKING_NAO_ENCONTRADA = documentoPublico(
  "Não encontrado",
  CORPO_TRACKING_NAO_ENCONTRADO,
);

/**
 * 404 uniforme do tracking: **idêntico** para qualquer motivo (token errado,
 * número inexistente, expirado, revogado, PIN ausente/errado, flag off). O
 * form de PIN faz parte da própria página uniforme — nunca é exibido só para
 * links que exigem PIN (não cria oráculo de existência, C-03) — e posta no
 * URL atual com `action=""`, preservando `?token=` na query sem JS e sem
 * token no HTML.
 */
export function paginaTrackingNaoEncontradaPublica(): string {
  return PAGINA_TRACKING_NAO_ENCONTRADA;
}

const CORPO_INDISPONIVEL = `<main id="conteudo" class="publico-pagina"><div class="publico-conteudo"><header class="publico-cabecalho"><p class="publico-sobretitulo">Acompanhamento público</p><h1 class="publico-titulo">Não foi possível consultar o rastreio agora</h1><p class="publico-subtitulo">Tente novamente em instantes.</p></header></div></main>`;

const PAGINA_INDISPONIVEL = documentoPublico(
  "Não foi possível consultar o rastreio agora",
  CORPO_INDISPONIVEL,
);

/** 503 uniforme fail-closed (sem número, token, motivo ou detalhe interno). */
export function paginaIndisponivelPublica(): string {
  return PAGINA_INDISPONIVEL;
}

/** 429 da página pública: mesma cópia PT-BR e Retry-After opcional em segundos. */
export function paginaMuitasTentativasPublica(retryAfterSec?: number | null): string {
  const n = Number(retryAfterSec);
  const espera =
    Number.isFinite(n) && n >= 1
      ? `<p class="publico-subtitulo">Tentar novamente em ${Math.trunc(n)} s</p>`
      : "";
  const corpo = `<main id="conteudo" class="publico-pagina"><div class="publico-conteudo"><header class="publico-cabecalho"><p class="publico-sobretitulo">Acompanhamento público</p><h1 class="publico-titulo">Muitas tentativas</h1><p class="publico-subtitulo">Tente novamente em instantes.</p>${espera}</header></div></main>`;
  return documentoPublico("Muitas tentativas", corpo);
}

/** 422 de forma do formulário de PIN (corpo/estrutura inválidos). */
export function paginaErroFormularioPublica(): string {
  const corpo = `<main id="conteudo" class="publico-pagina"><div class="publico-conteudo"><header class="publico-cabecalho"><p class="publico-sobretitulo">Acompanhamento público</p><h1 class="publico-titulo">Não foi possível acessar</h1><p class="publico-subtitulo">Revise os dados informados e tente novamente.</p></header></div></main>`;
  return documentoPublico("Não foi possível acessar", corpo);
}
