/**
 * A BUSCA DO SELETOR DE PRODUTO NO PEDIDO — a mesma régua do agente, com o
 * ranking que a tela do vendedor precisa.
 *
 * O seletor do "Criar pedido" não acha "saco lixo 100" porque a rota antiga
 * fazia `ilike %saco lixo 100%` na frase inteira. Aqui a seleção dos
 * candidatos usa `buscarComRelaxamento` (token difuso, número exato, sufixo de
 * unidade, sinônimo de balcão) — nada de régua paralela.
 *
 * O que esta camada acrescenta é só a ORDEM que o pedido pede:
 *  1. código exato / EAN (o que o leitor bipa) primeiro;
 *  2. quem casou pelo NOME;
 *  3. quem casou só por MARCA/categoria (ou pelo código numérico).
 *
 * Dentro de cada faixa, vale a ordem que `buscarComRelaxamento` já calcula
 * (relação direta antes de acessório, nota, nome).
 */
import {
  buscarComRelaxamento,
  mesmoCodigo,
  normalizar,
  pontuar,
  tokenizar,
  type ProdutoBuscavel,
} from "./busca";

export interface ProdutoBuscavelNaRota extends ProdutoBuscavel {
  id: string;
}

export function ordenarProdutosDaBusca<T extends ProdutoBuscavelNaRota>(
  produtos: readonly T[],
  consulta: string,
  exatos: readonly T[] = [],
): T[] {
  const alvo = normalizar(consulta);
  if (alvo === "") return [];
  const tokens = tokenizar(consulta);
  const porId = new Map<string, T>();

  // Faixa 0: código exato / EAN. Vem da leitura por chave (sobrevive até a um
  // catálogo maior que o pool) e também do pool (caso normalizado, ex.: zero
  // à esquerda). Deduplica por id.
  const adicionar = (produto: T) => {
    if (!porId.has(produto.id)) porId.set(produto.id, produto);
  };
  for (const produto of exatos) adicionar(produto);
  for (const produto of produtos) {
    if (mesmoCodigo(produto.codigo, alvo)) adicionar(produto);
  }

  const achados = buscarComRelaxamento(produtos, consulta).achados;
  type Faixa = { produto: T; faixa: number; indice: number };
  const resto: Faixa[] = [];
  achados.forEach((achado, indice) => {
    const produto = achado.produto;
    if (porId.has(produto.id)) return;
    if (mesmoCodigo(produto.codigo, alvo)) {
      adicionar(produto);
      return;
    }
    // Faixa 1: o NOME sozinho já satisfaz a consulta. Faixa 2: só marca,
    // categoria ou código numérico casaram.
    const notaSoNome = pontuar(
      { nome: produto.nome, codigo: "", marca: null, categoria: null },
      tokens,
    );
    resto.push({ produto, faixa: notaSoNome === null ? 2 : 1, indice });
  });

  resto.sort((a, b) => a.faixa - b.faixa || a.indice - b.indice);
  for (const item of resto) adicionar(item.produto);

  return [...porId.values()];
}
