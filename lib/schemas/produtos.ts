import { z } from "zod";

import { eanValido, normalizarEan } from "@/lib/catalogo/ean";
import { cativsnValido } from "@/lib/fiscal/rtc";

/**
 * O CONTRATO DO CATÁLOGO — um só, lido pela tela E pela rota.
 *
 * ⚠️ Um schema por lado é como nasce controle decorativo: a tela oferece um
 * campo, a rota descarta o que não conhece, e o dono da loja clica em algo que
 * não faz nada. O repo já pagou isso — a tela de tipos de agendamento tem um
 * botão "Reativar" que manda um campo que o Zod da rota ignora, e a resposta
 * volta 422 sem explicar. Aqui os dois lados importam daqui.
 */

/** Como o produto entrou no catálogo. Vocabulário ABERTO, sem CHECK no banco. */
export const ORIGENS_DO_PRODUTO = ["manual", "planilha", "nuvemshop"] as const;
export type OrigemDoProduto = (typeof ORIGENS_DO_PRODUTO)[number];

/**
 * Preço em texto livre → centavos.
 *
 * ⚠️ Uma loja de rua manda "R$ 5.499,00", "5499,00", "5.499" e "5499". As
 * quatro formas significam a mesma coisa, e adivinhar errado é caro nos dois
 * sentidos: ler "5.499" como 5,499 põe um iPhone a cinco reais; ler "5,49" como
 * 549 cobra cem vezes mais.
 *
 * A regra que desfaz a ambiguidade: o ÚLTIMO separador manda, e o critério é o
 * TAMANHO do grupo depois dele. Um grupo de milhar tem SEMPRE três dígitos —
 * é o que "milhar" quer dizer. Logo um ou dois dígitos depois do último
 * separador não podem ser milhar: só podem ser centavos.
 *
 * ⚠️ Esta regra dizia "exatamente dois dígitos", e um dígito caía no ramo do
 * milhar. Um dígito é justamente o que o Excel EMITE: uma célula formatada como
 * número exibindo `1.299,90` sai no CSV como `1299,9`, porque a planilha corta
 * o zero final. Medido no fonte que estava na main:
 *
 *     "1299,9"  ->  1299900  =  R$ 12.999,00     (dez vezes o preço)
 *     "1299.9"  ->  1299900  =  R$ 12.999,00
 *
 * Sem recusar e sem avisar — o catálogo nascia com o preço errado e o agente
 * respondia esse preço ao cliente, que é o desfecho que este arquivo existe
 * para impedir. A suíte ficava verde: nenhum caso tinha um único dígito.
 *
 * ⚠️ E a limpeza APAGAVA as letras em vez de recusar a célula, o que colava os
 * dígitos do que estivesse junto:
 *
 *     "R$ 5.499,00 (promo ate 10)"  ->  R$ 54.990.010,00
 *     "de 89,90 por 49,90"          ->  R$ 899.049,90
 *
 * Agora só o símbolo da moeda e o espaço saem; qualquer outro caractere faz a
 * função devolver `null`. Preço é o campo onde adivinhar custa caro, então ele
 * falha FECHADO: a linha vira erro com motivo, que a pessoa lê e corrige, em
 * vez de virar um número plausível que ninguém confere.
 */
export function precoParaCentavos(entrada: string): number | null {
  // Só moeda e espaço são ruído conhecido. O `\u00A0` é o espaço não-quebrável
  // que o Excel gera ao formatar como moeda, e ele não casa `\s` em toda engine.
  const semRuido = entrada.replace(/\u00A0/g, " ").replace(/R\$/gi, " ").trim();
  // Qualquer coisa fora de dígito e separador significa que não sabemos ler
  // esta célula — e não saber é um desfecho melhor que chutar.
  if (!/^\d[\d.,]*$/.test(semRuido)) return null;
  const limpo = semRuido;

  const ultimoPonto = limpo.lastIndexOf(".");
  const ultimaVirgula = limpo.lastIndexOf(",");
  const corte = Math.max(ultimoPonto, ultimaVirgula);

  let inteiros = limpo;
  let decimais = "";
  if (corte !== -1) {
    const depois = limpo.slice(corte + 1);
    // Um ou dois dígitos depois do último separador = centavos, porque grupo de
    // milhar tem sempre TRÊS. Três dígitos, ou nenhum, é separador de milhar.
    if (/^\d{1,2}$/.test(depois)) {
      inteiros = limpo.slice(0, corte);
      decimais = depois;
    }
  }

  const so = inteiros.replace(/[.,]/g, "");
  if (so === "" || !/^\d+$/.test(so)) return null;
  return Number(so) * 100 + Number(decimais.padEnd(2, "0") || 0);
}

const codigo = z
  .string()
  .trim()
  .min(1, "o código não pode ficar em branco")
  .max(60)
  // Sem espaço nas pontas nem espaço duplo: o código é identidade, e "IP15 "
  // criando uma segunda linha de "IP15" é duplicata que ninguém vê.
  .transform((v) => v.replace(/\s+/g, " "));

/**
 * O código pode ser OMITIDO no POST: o servidor gera `P-000001` crescente por
 * organização. Vazio/nulo também cai no caminho automático — a tela nova não
 * mostra o campo, e um cliente antigo que mande `codigo: ""` não pode receber
 * 422 por um valor que ele não quer preencher.
 */
const codigoOpcional = z.preprocess((valor) => {
  if (valor === undefined || valor === null) return undefined;
  if (typeof valor === "string" && valor.trim() === "") return undefined;
  return valor;
}, codigo.optional());

const AVISO_EAN_INVALIDO =
  "EAN/GTIN inválido: informe 8, 12, 13 ou 14 dígitos com dígito verificador";

/**
 * `ean` opcional: aceita nulo/vazio (limpa), normaliza separadores para
 * dígitos e valida o dígito verificador ANTES de chegar ao banco.
 */
const ean = z.preprocess(
  (valor) => {
    if (valor === undefined || valor === null) return valor;
    if (typeof valor !== "string") return valor;
    const texto = valor.trim();
    if (texto === "") return null;
    return normalizarEan(texto);
  },
  z
    .string()
    .nullable()
    .optional()
    .refine((v) => v === undefined || v === null || eanValido(v), AVISO_EAN_INVALIDO),
);

/**
 * Quem escolheu o NCM do produto (0256) — o vocabulário do CHECK
 * `catalog_products_ncm_origem_check`, espelhado aqui e coberto por
 * `tests/invariants/vocabulario-banco-x-typescript.test.ts`.
 */
export const ORIGENS_DO_NCM = ["sugerido", "manual"] as const;
export type OrigemDoNcm = (typeof ORIGENS_DO_NCM)[number];

const nome = z.string().trim().min(2, "o nome precisa de ao menos 2 letras").max(200);

export const produtoCreateSchema = z.object({
  codigo: codigoOpcional,
  ean,
  nome,
  descricao: z.string().trim().max(2000).optional(),
  marca: z.string().trim().max(80).optional(),
  categoria: z.string().trim().max(80).optional(),
  preco_cents: z.number().int().min(0, "preço não pode ser negativo"),
  moeda: z.string().trim().length(3).toUpperCase().default("BRL"),
  custo_cents: z.number().int().min(0).nullable().optional(),
  controla_estoque: z.boolean().default(true),
  quantidade: z.number().int().min(0).default(0),
  ativo: z.boolean().default(true),
  imagem_url: z.string().trim().url().max(2000).optional(),
  /** Fiscal (0216): NCM com 8 dígitos; NULL = vende sem nota até preencher. */
  ncm: z.string().trim().regex(/^\d{8}$/, "NCM tem 8 dígitos").nullable().optional(),
  /**
   * 0256 — quem escolheu o NCM. `sugerido` = a busca na tabela IBPT da org
   * preencheu o campo no formulário e a pessoa salvou; `manual` = digitado.
   * NULL = sem NCM ou linha anterior à coluna. Espelhado no CHECK do banco.
   */
  ncm_origem: z.enum(ORIGENS_DO_NCM).nullable().optional(),
  unidade: z.string().trim().max(10).nullable().optional(),
  cfop: z.string().trim().regex(/^\d{4}$/, "CFOP tem 4 dígitos").nullable().optional(),
  /**
   * RTC/IBS-CBS por item (0381–0383): CST/cClassTrib efetivos do produto,
   * redução de alíquota (regime regular) e cAtivSN próprio. Nulo herda o
   * padrão da configuração fiscal. Espelha os CHECKs do banco; a coerência
   * CST × cClassTrib com o valor já salvo no PATCH é conferida na rota.
   */
  cst_ibscbs: z
    .string()
    .trim()
    .regex(/^\d{3}$/, "CST do IBS/CBS tem 3 dígitos")
    .nullable()
    .optional(),
  cclass_trib: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "cClassTrib do IBS/CBS tem 6 dígitos")
    .nullable()
    .optional(),
  p_red_ibs: z
    .number()
    .finite()
    .min(0, "redução do IBS não pode ser negativa")
    .max(99.99, "redução do IBS deve ser menor que 100%")
    .nullable()
    .optional(),
  p_red_cbs: z
    .number()
    .finite()
    .min(0, "redução da CBS não pode ser negativa")
    .max(99.99, "redução da CBS deve ser menor que 100%")
    .nullable()
    .optional(),
  cativsn: z
    .string()
    .trim()
    .max(2)
    .nullable()
    .optional()
    .refine(
      (v) => v === null || v === undefined || cativsnValido(v),
      "cAtivSN inválido: use 01, 02, 03, 04 ou 90 (05–14 são de serviço e não valem para NF-e de mercadoria)",
    ),
  /** Vitrine (0228): destaque manual + preço promocional com validade. */
  destaque: z.boolean().optional(),
  preco_promocional_cents: z.number().int().min(0, "promoção não pode ser negativa").nullable().optional(),
  promocao_ate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "promoção até YYYY-MM-DD")
    .nullable()
    .optional(),
  /**
   * 0275 — a ficha do produto igual à do Mercos: IPI, observações, venda em
   * múltiplos de N, peso e dimensões (unidade e caixa master) e as variações.
   *
   * `comissao_pct` NÃO nasce aqui: a coluna existe desde a 0272 e já era lida
   * pela baixa de comissão — o que faltava era ela passar pelo formulário.
   */
  ipi_pct: z.number().min(0, "IPI não pode ser negativo").max(100, "IPI é % (0..100)").nullable().optional(),
  comissao_pct: z
    .number()
    .min(0, "comissão não pode ser negativa")
    .max(100, "comissão é % (0..100)")
    .nullable()
    .optional(),
  multiplo: z.number().int().min(1, "múltiplo mínimo é 1").max(100000).optional(),
  observacoes: z.string().trim().max(2000).nullable().optional(),
  peso_bruto_kg: z.number().min(0, "peso não pode ser negativo").nullable().optional(),
  largura_cm: z.number().min(0, "largura não pode ser negativa").nullable().optional(),
  altura_cm: z.number().min(0, "altura não pode ser negativa").nullable().optional(),
  comprimento_cm: z.number().min(0, "comprimento não pode ser negativo").nullable().optional(),
  caixa_peso_bruto_kg: z.number().min(0, "peso não pode ser negativo").nullable().optional(),
  caixa_largura_cm: z.number().min(0).nullable().optional(),
  caixa_altura_cm: z.number().min(0).nullable().optional(),
  caixa_comprimento_cm: z.number().min(0).nullable().optional(),
  /**
   * Cores e tamanhos, como o Mercos os chama. NÃO gera SKU filho (ver a
   * migration 0275): grava a combinação que o lojista definiu, e a tela a
   * devolve. `null` = produto simples, que é o caso de todos hoje.
   */
  variacoes: z
    .object({
      cores: z.array(z.string().trim().min(1).max(60)).max(50).default([]),
      tamanhos: z.array(z.string().trim().min(1).max(60)).max(50).default([]),
    })
    .nullable()
    .optional(),
});

/** Tudo opcional: o PATCH muda o que veio e não encosta no resto. */
/**
 * PATCH nunca altera o código: ele é a identidade que a importação, o Mercos e
 * a NF-e já usam. Quem mandar `codigo` recebe 422 nomeando o campo em vez de
 * ter o valor descartado em silêncio.
 */
export const produtoPatchSchema = produtoCreateSchema
  .omit({ codigo: true })
  .partial()
  .extend({
    codigo: z
      .unknown()
      .optional()
      .refine((v) => v === undefined, "o código não pode ser alterado depois do cadastro"),
  });

export type ProdutoCreate = z.infer<typeof produtoCreateSchema>;
export type ProdutoPatch = z.infer<typeof produtoPatchSchema>;

export interface Produto {
  id: string;
  codigo: string;
  ean: string | null;
  nome: string;
  descricao: string | null;
  marca: string | null;
  categoria: string | null;
  preco_cents: number;
  moeda: string;
  custo_cents: number | null;
  controla_estoque: boolean;
  quantidade: number;
  ativo: boolean;
  origem: string;
  imagem_url: string | null;
  ncm: string | null;
  /** 0256 — quem escolheu o NCM: `sugerido` (busca na IBPT), `manual` ou NULL. */
  ncm_origem: OrigemDoNcm | null;
  unidade: string | null;
  cfop: string | null;
  cst_ibscbs?: string | null;
  cclass_trib?: string | null;
  p_red_ibs?: number | null;
  p_red_cbs?: number | null;
  cativsn?: string | null;
  destaque: boolean;
  preco_promocional_cents: number | null;
  promocao_ate: string | null;
  /** 0275 — a ficha do Mercos. */
  ipi_pct: number | null;
  comissao_pct: number | null;
  multiplo: number;
  observacoes: string | null;
  peso_bruto_kg: number | null;
  largura_cm: number | null;
  altura_cm: number | null;
  comprimento_cm: number | null;
  caixa_peso_bruto_kg: number | null;
  caixa_largura_cm: number | null;
  caixa_altura_cm: number | null;
  caixa_comprimento_cm: number | null;
  /** Cores e tamanhos definidos — `null` = produto simples (ver 0275). */
  variacoes: VariacoesDoProduto | null;
  updated_at: string;
}

/** O shape de `catalog_products.variacoes` — o CHECK do banco cobra objeto. */
export interface VariacoesDoProduto {
  cores: string[];
  tamanhos: string[];
}

/** As colunas que a tela e a rota leem — uma lista, não duas. */
export const COLUNAS_DO_PRODUTO =
  "id, codigo, ean, nome, descricao, marca, categoria, preco_cents, moeda, custo_cents, " +
  "controla_estoque, quantidade, ativo, origem, imagem_url, ncm, ncm_origem, unidade, cfop, " +
  "cst_ibscbs, cclass_trib, p_red_ibs, p_red_cbs, cativsn, " +
  "destaque, preco_promocional_cents, promocao_ate, ipi_pct, comissao_pct, multiplo, " +
  "observacoes, peso_bruto_kg, largura_cm, altura_cm, comprimento_cm, caixa_peso_bruto_kg, " +
  "caixa_largura_cm, caixa_altura_cm, caixa_comprimento_cm, variacoes, updated_at";

/**
 * Porcentagem em texto livre → número. `""` e lixo viram `null`, que é
 * "não informado" — e não 0, que seria "isento" (a diferença importa na nota:
 * 0% de IPI é uma afirmação fiscal, vazio não é).
 *
 * Aceita "70", "70,5" e "70.5": o campo é percentual e a vírgula é o separador
 * que o teclado brasileiro oferece.
 */
export function pctParaNumero(entrada: string): number | null {
  const limpo = entrada.replace(/\s/g, "").replace(",", ".");
  if (limpo === "") return null;
  if (!/^\d+(\.\d+)?$/.test(limpo)) return null;
  const n = Number(limpo);
  return Number.isFinite(n) ? n : null;
}

/** Dimensão/peso em texto livre → número. Mesma régua do `pctParaNumero`. */
export const numeroDecimal = pctParaNumero;

/** `70` → `"70"`; `null` → `""`. Sem `,00` artificial no que é inteiro. */
export function numeroParaTexto(n: number | null): string {
  if (n === null) return "";
  return String(n);
}

/**
 * Preço de VITRINE (0228): a promoção vale quando há preço promocional E
 * (sem data final OU hoje dentro dela). Data em "YYYY-MM-DD" — compara
 * string, sem fuso, sem hora: promoção "até dia 10" vale o dia 10 inteiro.
 */
export function precoDeVitrine(produto: {
  preco_cents: number;
  preco_promocional_cents: number | null;
  promocao_ate: string | null;
}, hoje: string): { cents: number; emPromocao: boolean } {
  const promo = produto.preco_promocional_cents;
  if (promo == null) return { cents: produto.preco_cents, emPromocao: false };
  if (produto.promocao_ate && hoje > produto.promocao_ate) {
    return { cents: produto.preco_cents, emPromocao: false };
  }
  return { cents: promo, emPromocao: true };
}
