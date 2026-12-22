/**
 * Classificação visual das linhas de "Pedidos por cidade".
 *
 * O agrupamento e a chave IBGE são do Backend (`lib/comercial/por-cidade.ts`);
 * aqui só decidimos o que a tabela precisa DIZER para o operador:
 * - homônimo legítimo: mesmo nome em municípios diferentes (códigos IBGE
 *   distintos) — as duas linhas continuam separadas e recebem a marca de
 *   "municípios diferentes", nunca de erro;
 * - nome que não resolve (`revisar`) não é homônimo: recebe o selo de revisão
 *   e o link para os contatos daquela linha;
 * - a UF faz parte de todas as linhas, inclusive "sem UF".
 */

export interface CidadeClassificavel {
  chave: string;
  cidade: string;
  uf: string | null;
  codigoIbge?: string | null;
  semCidade?: boolean;
}

export interface RevisaoVisualDaCidade {
  revisar?: boolean;
  revisao?: { variantes?: string[] } | null;
  ufDivergente?: boolean;
  ufDivergentePeriodo?: boolean;
}

export function normalizarNomeDeCidade(cidade: string): string {
  return cidade
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Selo `revisar`: só para nome que não resolve no IBGE (`revisar=true`). */
export function temSeloRevisar(c: RevisaoVisualDaCidade): boolean {
  return Boolean(c.revisar);
}

/**
 * O link de revisão (contatos) aparece:
 * - em toda linha `revisar=true` (RIO NEGRO/SC), com selo;
 * - na linha que o Backend fundiu por grafia colada na mesma UF (#1355):
 *   `revisao.variantes` presente, `ufDivergente=false`, sem selo.
 * Linha divergente de UF continua com o link próprio do bloco de divergência.
 */
export function temLinkDeRevisao(c: RevisaoVisualDaCidade): boolean {
  if (c.revisar) return true;
  return Boolean(c.revisao && !c.ufDivergente && !c.ufDivergentePeriodo);
}

/**
 * Devolve as chaves das linhas que dividem o nome com OUTRO código IBGE.
 * Nome que não resolve (`codigoIbge` nulo), `Sem cidade` e duas linhas com o
 * mesmo código não são homônimos.
 */
export function chavesDeHomonimos(cidades: readonly CidadeClassificavel[]): Set<string> {
  const codigosPorNome = new Map<string, Set<string>>();
  for (const c of cidades) {
    if (c.semCidade || !c.codigoIbge) continue;
    const nome = normalizarNomeDeCidade(c.cidade);
    const codigos = codigosPorNome.get(nome) ?? new Set<string>();
    codigos.add(c.codigoIbge);
    codigosPorNome.set(nome, codigos);
  }
  const chaves = new Set<string>();
  for (const c of cidades) {
    if (c.semCidade || !c.codigoIbge) continue;
    if ((codigosPorNome.get(normalizarNomeDeCidade(c.cidade))?.size ?? 0) > 1) {
      chaves.add(c.chave);
    }
  }
  return chaves;
}

/**
 * Link para os contatos da linha não resolvida: o filtro de revisão disponível
 * na lista é cidade + UF. Se o Backend passar a mandar `revisao` com as
 * variantes, todas as grafias entram no mesmo link.
 */
export function hrefDeRevisaoDaCidade(c: {
  cidade: string;
  uf: string | null;
  revisao?: { variantes?: string[]; uf?: string | null } | null;
}): string {
  const params = new URLSearchParams();
  const variantes = c.revisao?.variantes?.length ? c.revisao.variantes : [c.cidade];
  for (const variante of variantes) params.append("cidade", variante);
  const uf = c.revisao?.uf ?? c.uf;
  if (uf) params.set("uf", uf);
  return `/app/contacts?${params.toString()}`;
}
