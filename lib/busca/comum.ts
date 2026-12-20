/**
 * Tipos e regras puras da busca global — compartilhados entre a paleta ⌘K,
 * a página `/app/busca` e a rota `/api/v1/busca`.
 *
 * A rota é a única fonte de dados; este arquivo não importa Supabase para rodar
 * no cliente. A busca continua textual: FTS nativo (`to_tsvector('simple')`,
 * via PostgREST `textSearch`) + filtros estruturados, sem embeddings e sem
 * provedor de IA.
 */

export const SECAO_IDS = [
  "conversas",
  "clientes",
  "pedidos",
  "leads",
  "produtos",
  "titulos",
] as const;

export type SecaoId = (typeof SECAO_IDS)[number];

export interface ItemDeBusca {
  id: string;
  href: string;
  titulo: string;
  subtitulo?: string;
}

export interface SecaoDeBusca {
  id: SecaoId;
  rotulo: string;
  itens: ItemDeBusca[];
}

export interface ResultadoDaBusca {
  secoes: SecaoDeBusca[];
  /** Entidades cuja consulta FALHOU — a tela precisa dizer a lacuna. */
  falharam: SecaoId[];
}

/** Abaixo disso é navegação pura: a paleta abre no trabalho do dia. */
export const MINIMO_DE_LETRAS = 2;

/**
 * Sem acento e sem caixa: ninguém digita "orçamento" com cedilha às pressas.
 * Compartilhado pela paleta e pela página de resultados — o mesmo termo tem de
 * casar do mesmo jeito nos dois lugares.
 */
export function normalizar(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export const ROTULOS: Record<SecaoId, string> = {
  conversas: "Conversas",
  clientes: "Clientes",
  pedidos: "Pedidos",
  leads: "Leads",
  produtos: "Produtos",
  titulos: "Títulos",
};

/**
 * Ordem das seções = ordem do dia: quem atende (conversas), quem é o cliente,
 * o que já foi pedido, o funil, o catálogo, o que vence.
 */
export const ORDEM_SECOES: SecaoId[] = [...SECAO_IDS];

export interface FiltrosDeBusca {
  entidade?: SecaoId;
  /** Data inicial (YYYY-MM-DD), inclusiva. */
  de?: string;
  /** Data final (YYYY-MM-DD), inclusiva. */
  ate?: string;
  /** Filtro estruturado de status (aplicado às entidades que têm status). */
  status?: string;
}

/**
 * Diz o que tentar quando a busca não achou nada — nunca inventa registro.
 * Lista curta e acionável; a tela escolhe o que exibir.
 */
export function sugestoesDeRefino(filtros: FiltrosDeBusca): string[] {
  const dicas = ["Tente menos palavras ou apenas uma palavra-chave."];
  if (filtros.entidade) dicas.push("Troque o tipo de resultado ou escolha “Todos”.");
  if (filtros.de || filtros.ate) dicas.push("Remova ou amplie o período.");
  if (filtros.status) dicas.push("Limpe o filtro de status.");
  dicas.push("Confira a grafia do nome, do número do pedido ou do código do produto.");
  return dicas;
}
