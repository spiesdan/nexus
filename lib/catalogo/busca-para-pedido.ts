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
  mesmoCodigoOuEan,
  normalizar,
  pontuar,
  tokenizar,
  type ProdutoBuscavel,
} from "./busca";

export interface ProdutoBuscavelNaRota extends ProdutoBuscavel {
  id: string;
}

/**
 * O FILTRO DE CANDIDATOS QUE VAI AO BANCO — derivado da MESMA tokenização da
 * pontuação, e só como SUPERCONJUNTO.
 *
 * O defeito medido em 18/12/2026: a rota pedia `.limit(2000)` do catálogo da
 * org, o PostgREST cortava a resposta em 1.000 (`PGRST_DB_MAX_ROWS`) e o
 * ranking rodava em memória sobre essa amostra. Com 1.132 ativos, os três
 * VERDINHA (posições 1.128–1.130) ficavam fora do corte e a busca respondia
 * "nenhum produto encontrado" para produto ativo.
 *
 * Aqui o banco devolve só linhas que podem casar com algum token da consulta;
 * o ranking (código exato/EAN, nome, marca) continua sendo
 * `ordenarProdutosDaBusca`, com `buscarComRelaxamento`/`pontuar`. O filtro
 * abaixo não decide relevância nem substitui a régua: ele só evita o corte
 * antes de a régua ver os candidatos.
 *
 * Caixa/acento: `normalizar` já entrega o token sem acento; o banco guarda o
 * texto CRU ("ÁGUA", "PEÇA"). No LIKE do Postgres, `_` casa qualquer caractere
 * — então vogais viram `_` (e cada `c` ganha a variante `ç`), o que faz o
 * filtro casar "agua" com "ÁGUA" e "peca" com "PEÇA" sem abaixar/remover nada
 * do dado gravado.
 *
 * Palavra longa ganha também o prefixo de 4 caracteres: "vassouras" acha o
 * "VASSOURA" (prefixo nos dois sentidos) e erros depois do quarto caractere
 * seguem candidatos para a pontuação decidir. Código/EAN continua tendo a
 * leitura exata separada na rota (`codigo.eq(busca)`); por isso o filtro de
 * texto não inclui `codigo` exceto quando a consulta declara "código 3".
 */
function variantesDeCedilha(token: string): string[] {
  const posicoes = [...token]
    .map((ch, i) => (ch === "c" ? i : -1))
    .filter((i) => i >= 0);
  if (posicoes.length === 0) return [token];
  if (posicoes.length > 2) return [token];
  const saida: string[] = [""];
  for (let i = 0; i < token.length; i += 1) {
    const ch = token[i] ?? "";
    if (posicoes.includes(i)) {
      const atuais = saida.splice(0, saida.length);
      for (const p of atuais) {
        saida.push(`${p}${ch}`, `${p}ç`);
      }
    } else {
      for (let k = 0; k < saida.length; k += 1) saida[k] = `${saida[k]}${ch}`;
    }
  }
  return saida;
}

function padraoIlikeDoToken(token: string): string {
  // Só vogais viram curinga de acento. Consoante fica literal para o filtro
  // continuar estreito o bastante; `ç` já chega pelas variantes acima.
  return [...token].map((ch) => ("aeiou".includes(ch) ? "_" : ch)).join("");
}

function padroesDePalavra(palavra: string): string[] {
  const padroes = new Set<string>();
  for (const variante of variantesDeCedilha(palavra)) {
    // O termo literal cobre o nome gravado sem acento (a maioria) e o curinga
    // com `_` cobre a variante acentuada ("ÁGUA"/"PEÇA"); os dois juntos são
    // superconjunto e o ranking decide a relevância.
    padroes.add(variante);
    padroes.add(padraoIlikeDoToken(variante));
    if (variante.length > 4) {
      padroes.add(variante.slice(0, 4));
      padroes.add(padraoIlikeDoToken(variante.slice(0, 4)));
    }
  }
  return [...padroes];
}

function padroesDeNumero(numero: string): string[] {
  const padroes = new Set<string>([numero]);
  // "0613" e "613" são o mesmo código para `mesmoCodigo`; o filtro precisa
  // deixar o produto chegar ao ranking nos dois sentidos.
  const semZero = numero.replace(/^0+(?=\d)/, "");
  if (semZero !== numero) padroes.add(semZero);
  return [...padroes];
}

/**
 * Devolve a expressão `or(...)` do PostgREST com os candidatos da busca, ou
 * `null` quando a consulta não tem nenhum token útil (só ruído/stopword).
 * A rota dá `.or(...)` ANTES do limite/ordem para o corte do servidor acontecer
 * sobre o conjunto que interessa, não sobre o catálogo inteiro.
 */
export function filtroIlikeDeCandidatosNoBanco(consulta: string): string | null {
  const { palavras, numeros, codigos } = tokenizar(consulta);
  const condicoes = new Set<string>();
  const adicionar = (campos: readonly string[], padroes: readonly string[]) => {
    for (const campo of campos) {
      for (const padrao of padroes) {
        condicoes.add(`${campo}.ilike.%${padrao}%`);
      }
    }
  };

  for (const palavra of palavras) {
    adicionar(["nome", "marca", "categoria"], padroesDePalavra(palavra));
  }
  for (const numero of numeros) {
    adicionar(["nome", "marca", "categoria"], padroesDeNumero(numero));
  }
  for (const codigo of codigos) {
    // "código 3" / "ref 3513": o número é identidade; a referência também pode
    // estar escrita no nome ("COD. 3513"), então texto + colunas `codigo`/`ean`.
    adicionar(["nome", "marca", "categoria", "codigo", "ean"], padroesDeNumero(codigo));
  }

  return condicoes.size > 0 ? [...condicoes].join(",") : null;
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
    if (mesmoCodigoOuEan(produto, alvo)) adicionar(produto);
  }

  const achados = buscarComRelaxamento(produtos, consulta).achados;
  type Faixa = { produto: T; faixa: number; indice: number };
  const resto: Faixa[] = [];
  achados.forEach((achado, indice) => {
    const produto = achado.produto;
    if (porId.has(produto.id)) return;
    if (mesmoCodigoOuEan(produto, alvo)) {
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
