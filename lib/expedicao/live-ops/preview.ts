/**
 * FLAG DA PRÉVIA F1 — a UI antiga continua sendo a de produção (G9/F1.QA10).
 *
 * A rota `/app/expedicao/preview` só existe quando `EXPEDICAO_F1_PREVIEW=1`.
 * A flag é lida no servidor via lib/env.ts (enum 0/1 com .catch("0") para não
 * derrubar o boot com valor inválido/vazio); ausente/inválido/0 = 404. O
 * `.env.example` documenta a variável desligada por padrão.
 */
export function previewF1Habilitada(valor: string | undefined): boolean {
  return valor === "1";
}

export type CenarioDaPrevia = "normal" | "erro" | "carregando" | "vazio";
export type ConjuntoDaPrevia = "padrao" | "massa";
export type MapaForcadoDaPrevia = "osm" | null;
export type FonteDaPrevia = "api" | "fixtures";

export interface OpcoesDaPrevia {
  cenario: CenarioDaPrevia;
  conjunto: ConjuntoDaPrevia;
  atrasoMs: number;
  mapaForcado: MapaForcadoDaPrevia;
  filtroVazio: boolean;
  fonte: FonteDaPrevia;
}

/**
 * Ganchos de avaliação da PRÉVIA (QA F1.QA2/QA6/QA7), nunca controles de
 * operador: não há seletor de provedor na interface. `?mapa=osm` simula o
 * fallback raster; `?f1=erro` faz a primeira leitura falhar para medir o
 * "Tentar novamente"; `?atraso=ms` segura a resposta para medir o esqueleto;
 * `?conjunto=250` usa a massa de 250 cargas; `?f1=filtro-vazio` já abre com
 * uma busca sem resultado; `?f1=vazio` devolve o acervo vazio legítimo.
 * `?fonte=fixtures` é gancho explícito de QA/prévia; sem parâmetro a fonte
 * padrão é `"api"` (endpoints reais do #1371) e nunca cai em fixtures em
 * silêncio.
 */
export function lerOpcoesDaPrevia(
  parametros: Record<string, string | string[] | undefined>,
  fontePadrao: FonteDaPrevia = "api",
): OpcoesDaPrevia {
  const pegar = (nome: string): string | undefined => {
    const v = parametros[nome];
    return Array.isArray(v) ? v[0] : v;
  };
  const f1 = pegar("f1");
  const cenario: CenarioDaPrevia =
    f1 === "erro" || f1 === "carregando" || f1 === "vazio" ? f1 : "normal";
  const conjunto: ConjuntoDaPrevia = pegar("conjunto") === "250" ? "massa" : "padrao";
  const mapaForcado: MapaForcadoDaPrevia = pegar("mapa") === "osm" ? "osm" : null;
  const atrasoTexto = pegar("atraso");
  const atrasoBruto = atrasoTexto === undefined || atrasoTexto === "" ? Number.NaN : Number(atrasoTexto);
  const atrasoPadrao = cenario === "carregando" ? 1800 : 0;
  const atrasoMs = Number.isFinite(atrasoBruto) && atrasoBruto >= 0 ? Math.min(atrasoBruto, 10_000) : atrasoPadrao;
  const fonteBruta = pegar("fonte");
  const fonte: FonteDaPrevia =
    fonteBruta === "api" || fonteBruta === "fixtures" ? fonteBruta : fontePadrao;
  return {
    cenario,
    conjunto,
    atrasoMs,
    mapaForcado,
    filtroVazio: f1 === "filtro-vazio",
    fonte,
  };
}
