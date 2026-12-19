import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import type { NavDestination } from "@/lib/navigation/registry";

import {
  MINIMO_DE_LETRAS,
  normalizar,
  ORDEM_SECOES,
  type FiltrosDeBusca,
  type ResultadoDaBusca,
  type SecaoDeBusca,
} from "./comum";
import { buscarLegado } from "./legado";

export {
  MINIMO_DE_LETRAS,
  normalizar,
  ROTULOS,
  SECAO_IDS,
  sugestoesDeRefino,
  type FiltrosDeBusca,
  type ItemDeBusca,
  type ResultadoDaBusca,
  type SecaoDeBusca,
  type SecaoId,
} from "./comum";

/**
 * Motor da Global Search (§17 SHELL) — a MESMA rota da paleta ⌘K e da página
 * `/app/busca`.
 *
 * A consulta acontece no servidor (`GET /api/v1/busca`) com FTS nativo
 * (`to_tsvector('simple')`) e filtros estruturados. Aqui fica só a borda do
 * cliente: o termo tem de ter 2 letras, a ordem das seções é a do dia e a
 * resposta de uma requisição antiga não sobrescreve a do termo atual.
 */

/**
 * Os destinos do registry que casam com o termo (rótulo + descrição).
 * Termo vazio devolve VAZIO — quem abre a paleta sem digitar quer o trabalho
 * do dia, e quem abre a página de resultados quer o campo pronto.
 */
export function telasQueCasam(visiveis: NavDestination[], termo: string): NavDestination[] {
  const t = normalizar(termo.trim());
  if (t === "") return [];
  return visiveis.filter((d) => normalizar(`${d.label} ${d.description}`).includes(t));
}

export async function buscarEntidades(
  termo: string,
  limite = 5,
  filtros: FiltrosDeBusca = {},
): Promise<SecaoDeBusca[]> {
  return (await buscarEntidadesComFalhas(termo, limite, filtros)).secoes;
}

/**
 * A versão que também diz o que NÃO foi consultado.
 *
 * A rota devolve `falharam` por seção; erro de rede faz TODAS as seções
 * falharem, porque "não consegui perguntar" não pode virar "nada encontrado".
 */
export async function buscarEntidadesComFalhas(
  termo: string,
  limite = 5,
  filtros: FiltrosDeBusca = {},
): Promise<ResultadoDaBusca> {
  const t = termo.trim();
  if (t.length < MINIMO_DE_LETRAS) return { secoes: [], falharam: [] };

  const params = new URLSearchParams();
  params.set("q", t);
  params.set("limite", String(Math.min(20, Math.max(1, Math.trunc(limite)))));
  if (filtros.entidade) params.set("entidade", filtros.entidade);
  if (filtros.de) params.set("de", filtros.de);
  if (filtros.ate) params.set("ate", filtros.ate);
  if (filtros.status) params.set("status", filtros.status);

  try {
    const r = await apiClient.get<{ data: ResultadoDaBusca }>(`/api/v1/busca?${params.toString()}`);
    const data = r.data;
    return {
      secoes: Array.isArray(data?.secoes) ? data.secoes : [],
      falharam: Array.isArray(data?.falharam) ? data.falharam : [],
    };
  } catch (err) {
    // Flag O-01 desligada (default do tenant): mantém a busca legada, que já
    // existe em produção, sem expor a busca textual nova.
    if (err instanceof ApiError && err.status === 403) {
      return buscarLegado(t, limite);
    }
    return { secoes: [], falharam: [...ORDEM_SECOES] };
  }
}
