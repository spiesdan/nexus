/**
 * Capacidades de COMÉRCIO — o que o cliente já comprou e o que existe à venda.
 *
 * Ficou de fora do épico até ser cobrado, e era a lacuna mais direta do pilar 1:
 * um agente de vendas que não enxerga o catálogo nem o histórico de pedidos
 * negocia no escuro — promete o que não existe, ou repete uma oferta que o
 * cliente já comprou.
 *
 * Service role bypassa RLS: TODA query filtra `organization_id` manualmente, e a
 * fonte é sempre `ctx.organizationId` (token/cookie), NUNCA o input.
 */
import { z } from "zod";

import { logger } from "@/lib/logger";
import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import { resolverFotoDoProduto } from "@/lib/catalogo/foto-do-produto";
import { fichaDoProduto } from "@/lib/catalogo/ficha-do-produto";

import type { McpContext, McpToolDefinition } from "../types";
import { buscarComRelaxamento, normalizar, type Achado } from "@/lib/catalogo/busca";
import { agregadosDoMes } from "@/lib/comercial/contexto-indicadores";
import { contaComoVenda } from "@/lib/comercial/dashboard";
import { criarPedidoComercial } from "@/lib/comercial/criar-pedido";
import { diaNoFuso } from "@/lib/comercial/inteligencia";
import { fusoValido, intervaloDoMesNoFuso } from "@/lib/comercial/visao-do-mes";
import { extremosDoPeriodo, janelaDoDia } from "@/lib/comercial/janela-do-dia";
import { precoDeVitrine } from "@/lib/schemas/produtos";

// ---------------------------------------------------------------------------
// pedidos de um cliente
// ---------------------------------------------------------------------------

const pedidosInputShape = {
  contact_id: z.string().uuid().describe("O cliente cujos pedidos se quer ver."),
  limite: z.number().int().min(1).max(20).optional().default(10),
};

export const crmListContactOrders: McpToolDefinition<typeof pedidosInputShape> = {
  name: "crm_list_contact_orders",
  description:
    "Lista os pedidos de um contato, do mais recente para o mais antigo, com status, valor, " +
    "forma de pagamento, situação de entrega e código de rastreio. Use antes de prometer prazo " +
    "ou repetir oferta: o cliente pode já ter comprado.",
  inputSchema: pedidosInputShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    const { data, error } = await ctx.supabase
      .from("orders")
      .select(
        "id, external_id, external_provider, status, total_cents, currency, payment_method, fulfillment_status, tracking_code, ordered_at, is_anonymized",
      )
      .eq("organization_id", ctx.organizationId)
      .eq("contact_id", input.contact_id)
      .order("ordered_at", { ascending: false, nullsFirst: false })
      .limit(input.limite);

    if (error) throw new Error(`listar_pedidos_falhou: ${error.message}`);

    return {
      pedidos: (data ?? []).map((p) => ({
        ...p,
        // Pedido anonimizado por LGPD continua contando para histórico, mas o
        // conteúdo não volta: dizer isso é melhor que devolver campos vazios e
        // deixar o modelo concluir que o cliente nunca comprou.
        ...(p.is_anonymized ? { aviso: "pedido anonimizado a pedido do titular" } : {}),
      })),
    };
  },
};

// ---------------------------------------------------------------------------
// resumo de vendas da loja
// ---------------------------------------------------------------------------

const dataIsoSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "date usa AAAA-MM-DD")
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, "date inválida");

const resumoDeVendasInputShape = {
  period: z
    .enum(["day", "month"])
    .optional()
    .default("day")
    .describe('Período do resumo: "day" (o dia) ou "month" (o mês inteiro). Padrão: day.'),
  date: dataIsoSchema
    .optional()
    .describe("Data de referência no formato AAAA-MM-DD, no fuso da organização. Padrão: hoje."),
};

export const crmSalesSummary: McpToolDefinition<typeof resumoDeVendasInputShape> = {
  name: "crm_sales_summary",
  description:
    "Resume as vendas da loja: quanto foi vendido, quantos pedidos e o ticket médio no dia ou no mês, " +
    "além do total do mês. Usa a mesma agregação do painel, no fuso da organização. Devolve zeros " +
    "quando não há venda; nunca inventa número.",
  inputSchema: resumoDeVendasInputShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    const { data: org, error: erroOrg } = await ctx.supabase
      .from("organizations")
      .select("timezone")
      .eq("id", ctx.organizationId)
      .maybeSingle();
    if (erroOrg) throw new Error(`ler_timezone_falhou: ${erroOrg.message}`);

    const fuso = fusoValido((org as unknown as { timezone?: string | null } | null)?.timezone ?? null);
    const hoje = diaNoFuso(new Date().toISOString(), fuso);
    const dataReferencia = input.date ?? hoje;
    const mes = dataReferencia.slice(0, 7);

    // A MESMA fonte do /api/v1/home/mes e dos Indicadores. A janela começa no
    // mês pedido: o resumo não precisa dos 13 meses da home, só do mês e do dia.
    const { agregados } = await agregadosDoMes({
      supabase: ctx.supabase,
      orgId: ctx.organizationId,
      mes,
      fuso,
      hoje,
      inicioJanela: `${mes}-01`,
    });

    const doDia = agregados.serieDiaria.find((p) => p.dia === dataReferencia);
    const doMes = input.period === "month";
    const vendido = doMes ? agregados.vendidoMes : (doDia?.cents ?? 0);
    const qtd = doMes ? agregados.qtdMes : (doDia?.qtd ?? 0);

    return {
      vendido_cents: vendido,
      qtd_pedidos: qtd,
      ticket_medio_cents: qtd === 0 ? 0 : Math.round(vendido / qtd),
      vendido_mes_cents: agregados.vendidoMes,
      qtd_mes: agregados.qtdMes,
      data_referencia: dataReferencia,
      timezone: fuso,
    };
  },
};

// ---------------------------------------------------------------------------
// entrega dos pedidos internos (expedição)
// ---------------------------------------------------------------------------

const entregaInputShape = {
  contact_id: z.string().uuid().describe("O cliente que pergunta sobre a entrega."),
  order_numero: z
    .number()
    .int()
    .positive()
    .optional()
    .describe("Número do pedido (PED-0042 → 42). Sem ele, devolve os pedidos mais recentes do contato."),
};

export const commercialDeliveryStatus: McpToolDefinition<typeof entregaInputShape> = {
  name: "commercial_delivery_status",
  description:
    "Consulta a situação de ENTREGA dos pedidos internos do contato: se já embarcou, em qual carga, " +
    "e se está separado (na_carga), a caminho (em_rota), entregue ou devolvido. Use quando o cliente " +
    "perguntar 'e meu pedido?', 'saiu para entrega?', 'chegou?' — responda com este status em vez de " +
    "prometer prazo. Pedido sem embarque volta embarcado=false (ainda não saiu).",
  inputSchema: entregaInputShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    let q = ctx.supabase
      .from("commercial_orders")
      .select("id, numero, status")
      .eq("organization_id", ctx.organizationId)
      .eq("contact_id", input.contact_id);
    if (input.order_numero !== undefined) q = q.eq("numero", input.order_numero);
    const { data: pedidos, error } = await q.order("numero", { ascending: false }).limit(20);
    if (error) throw new Error(`consultar_entrega_falhou: ${error.message}`);

    if (!pedidos || pedidos.length === 0) {
      return {
        pedidos: [],
        aviso: "nenhum pedido interno encontrado para este contato — não prometa entrega sem isto.",
      };
    }

    // Segunda query: o embarque. Duas leituras em vez de um embed aninhado
    // com cast — a lista é de no máximo 20 pedidos.
    const { data: embarques, error: errEmb } = await ctx.supabase
      .from("shipment_orders")
      .select("order_id, sequencia, status, shipments ( numero, status )")
      .eq("organization_id", ctx.organizationId)
      .in("order_id", pedidos.map((p) => p.id));
    if (errEmb) throw new Error(`consultar_carga_falhou: ${errEmb.message}`);

    interface Embarque {
      order_id: string;
      sequencia: number;
      status: string;
      shipments: Array<{ numero: number; status: string }> | { numero: number; status: string } | null;
    }
    const porPedido = new Map<string, Embarque>();
    for (const e of (embarques ?? []) as unknown as Embarque[]) porPedido.set(e.order_id, e);

    return {
      pedidos: pedidos.map((p) => {
        const e = porPedido.get(p.id);
        const carga = e
          ? Array.isArray(e.shipments)
            ? (e.shipments[0] ?? null)
            : e.shipments
          : null;
        return {
          pedido: `PED-${String(p.numero).padStart(4, "0")}`,
          pedido_status: p.status,
          embarcado: !!e && !!carga,
          ...(e && carga
            ? {
                carga_numero: carga.numero,
                carga_status: carga.status,
                entrega_status: e.status,
                ordem_na_rota: e.sequencia,
              }
            : {}),
        };
      }),
    };
  },
};

// ---------------------------------------------------------------------------
// buscar no catálogo
// ---------------------------------------------------------------------------

const produtosInputShape = {
  termo: z
    .string()
    .trim()
    .min(2)
    .describe("o que a pessoa disse — pode ser o nome, a marca, o código ou tudo junto"),
  // Teto 60 (era 20): pergunta ampla ("saco de lixo", 47 opções) precisa da
  // lista INTEIRA para o agente mandar tudo de uma vez — medido em 2026-10-15.
  // Default segue 8 para pergunta específica; ampla pede limite alto.
  limite: z.number().int().min(1).max(60).optional().default(8),
  // Default FALSE de propósito (medido em 2026-10-15): com `true`, loja cujo
  // estoque não é contado some da resposta — "solupa" devolvia só o 20L
  // (único com saldo) e escondia o 2L/5L/60L que a loja TEM. Cada item já vem
  // com `disponivel` explícito; quem decide o que prometer é o agente, com a
  // regra de confirmar estoque antes de fechar.
  somente_disponiveis: z.boolean().optional().default(false),
};

/** O preço como a pessoa lê, não como o banco guarda. */
function precoLegivel(cents: number, moeda: string): string {
  const valor = (cents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 });
  return moeda === "BRL" ? `R$ ${valor}` : `${moeda} ${valor}`;
}

/** Uma linha de `catalog_products` como a busca a lê. */
interface LinhaDoCatalogo {
  id: string;
  codigo: string;
  nome: string;
  descricao: string | null;
  marca: string | null;
  categoria: string | null;
  preco_cents: number;
  moeda: string;
  controla_estoque: boolean;
  quantidade: number;
  destaque: boolean | null;
  preco_promocional_cents: number | null;
  promocao_ate: string | null;
}

/**
 * A faixa a que o produto pertence, para o agente RESUMIR em vez de listar.
 *
 * O que se pede numa loja é "papel higiênico"; o que se escolhe é o tamanho.
 * Agrupar por número de rolos (e, na falta dele, por metragem) é o recorte que
 * o cliente entende — "8 rolos", "16 rolos", "96 rolos".
 */
export function faixaDoProduto(nome: string): string {
  const n = normalizar(nome);
  const rolos = /(\d+)\s*rolos?\b/.exec(n);
  if (rolos?.[1] !== undefined) return `${rolos[1]} rolos`;
  const metros = /(\d+)\s*(?:metros?|mts?|m)\b/.exec(n);
  if (metros?.[1] !== undefined) return `${metros[1]} m`;
  return "outras opções";
}

function ordemDaFaixa(faixa: string): number {
  const n = /(\d+)/.exec(faixa);
  return n?.[1] !== undefined ? Number(n[1]) : Number.POSITIVE_INFINITY;
}

export interface ResumoDoCatalogo {
  /** Produtos que casaram o pedido inteiro (nota ≥ 0,75), não só parte dele. */
  do_pedido: number;
  /** Quantos desses o agente está vendo na lista. */
  mostrados: number;
  /** Casaram só parte do pedido (ex.: "papel toalha" para quem pediu "papel higiênico"). */
  parecidos: number;
  /** Acessórios/alternativas (o dispenser de quem pediu o papel). */
  relacionados: number;
  faixas: Array<{
    faixa: string;
    opcoes: number;
    com_estoque: number;
    preco_de: string;
    preco_ate: string;
  }>;
}

/**
 * O resumo que impede a amostra de virar catálogo.
 *
 * ═══ O defeito que motiva ═══════════════════════════════════════════════════
 *
 * "oi, tem papel higiênico?" — a busca devolveu `total_encontrados: 40` e os 8
 * primeiros; o modelo respondeu 2 ("os que têm estoque") e a pessoa perguntou
 * "mas tem muito mais papel no sistema, por que não listou todos?".
 *
 * O `total_encontrados` sozinho não bastou: 40 é um número sem forma, e o
 * modelo não tinha como dizer QUAIS eram as outras 38 sem listar 38. O resumo
 * dá a forma — quantas opções do pedido existem, quantas com saldo e em que
 * faixas — e separa o que é parecido (papel toalha) do que é acessório
 * (dispenser) para o agente não prometer o catálogo errado.
 *
 * `do_pedido` conta só o pelotão de frente: `relacao === 'direta'` e nota de
 * pelo menos 0,75 — a faixa em que o produto casou TODAS as palavras do pedido,
 * com a tolerância de prefixo/erro de digitação da busca (0,9 e 0,75). Abaixo
 * disso o item casou só parte: "papel toalha" para quem pediu "papel
 * higiênico" fica em 0,5 e vira `parecidos`, não opção do pedido.
 *
 * Quando a busca inteira fica abaixo de 0,75 (pedido com erro feio, loja
 * pequena), o corte cai para a nota do melhor resultado — o pelotão é o melhor
 * que existe, e `do_pedido` nunca fica zero havendo resultado.
 */
export function resumirFaixas(
  achados: ReadonlyArray<Achado<LinhaDoCatalogo>>,
  mostrados: number,
  hoje: string,
): ResumoDoCatalogo {
  const diretos = achados.filter((a) => a.relacao === "direta");
  const notaDeFrente = diretos.reduce((maior, a) => Math.max(maior, a.nota), 0);
  const corte = Math.min(0.75, notaDeFrente);
  const doPedido = diretos.filter((a) => a.nota >= corte - 1e-9);

  const grupos = new Map<
    string,
    { opcoes: number; com_estoque: number; de: number; ate: number; moeda: string }
  >();
  for (const { produto } of doPedido) {
    const faixa = faixaDoProduto(produto.nome);
    const vitrine = precoDeVitrine(
      {
        preco_cents: produto.preco_cents,
        preco_promocional_cents: produto.preco_promocional_cents,
        promocao_ate: produto.promocao_ate,
      },
      hoje,
    );
    const grupo = grupos.get(faixa) ?? {
      opcoes: 0,
      com_estoque: 0,
      de: vitrine.cents,
      ate: vitrine.cents,
      moeda: produto.moeda,
    };
    grupo.opcoes += 1;
    if (!produto.controla_estoque || produto.quantidade > 0) grupo.com_estoque += 1;
    grupo.de = Math.min(grupo.de, vitrine.cents);
    grupo.ate = Math.max(grupo.ate, vitrine.cents);
    grupos.set(faixa, grupo);
  }

  const faixas = [...grupos.entries()]
    .sort(([a], [b]) => ordemDaFaixa(a) - ordemDaFaixa(b) || a.localeCompare(b))
    .map(([faixa, g]) => ({
      faixa,
      opcoes: g.opcoes,
      com_estoque: g.com_estoque,
      preco_de: precoLegivel(g.de, g.moeda),
      preco_ate: precoLegivel(g.ate, g.moeda),
    }));

  return {
    do_pedido: doPedido.length,
    mostrados,
    parecidos: diretos.length - doPedido.length,
    relacionados: achados.length - diretos.length,
    faixas,
  };
}

/**
 * O aviso que a busca manda junto com o resultado.
 *
 * ⚠️ OS DOIS SOMAM, NÃO SE EXCLUEM — e a ordem importa. Eram `if/else` com o
 * empate ganhando, e a precedência reabria justamente o buraco que o
 * relaxamento veio fechar. Medido: "iphone 15 pro 512" numa loja sem nenhum 512
 * relaxa, acha o 128 e o 256, os dois empatam em 1.000 — e o agente recebia
 * "pergunte qual é" em vez de "não há 512 aqui". Ele perguntaria "128 ou 256?"
 * a quem pediu 512.
 *
 * E não é coincidência rara: os dois coincidem SEMPRE que a variante ausente
 * empata os candidatos restantes, que é o formato do caso.
 *
 * O relaxamento vem primeiro porque é a restrição mais forte: saber que a loja
 * não tem o que foi pedido muda a resposta inteira; saber qual dos dois é
 * apenas a próxima pergunta.
 */
/**
 * Tamanho da página da varredura do catálogo.
 *
 * 1000 é o `max_rows` declarado em `supabase/config.toml:12` — pedir mais numa
 * página não traz mais nada, o servidor corta de qualquer jeito.
 */
const TAMANHO_DA_PAGINA = 1000;

/**
 * Teto DECLARADO da varredura: 10 páginas = 10 000 produtos.
 *
 * O teto existe porque a pontuação roda em memória e um catálogo sem limite
 * puxaria a loja inteira a cada pergunta de preço. O que muda em relação ao
 * `.limit(2000)` anterior não é só o número: é que estourar este teto agora
 * PRODUZ UM SINAL (`varreduraParcial`) em vez de virar silêncio.
 */
const PAGINAS_MAXIMAS = 10;

export function avisosDaBusca(input: {
  empate: boolean;
  ignorados: readonly string[];
  /** Tudo que voltou é acessório/alternativa — opcional para não quebrar chamadas existentes. */
  soRelacionadas?: boolean;
  /**
   * A lista é uma AMOSTRA do que casou o pedido. `do_pedido` = quantas opções
   * existem; `mostrados` = quantas vieram nesta resposta.
   */
  parcial?: { do_pedido: number; mostrados: number };
}): string {
  const avisos: string[] = [];
  if (input.parcial !== undefined && input.parcial.do_pedido > input.parcial.mostrados) {
    avisos.push(
      `há ${input.parcial.do_pedido} opções que casam o pedido e esta lista mostra ` +
        `${input.parcial.mostrados}. Diga quantas são no total e resuma por faixa ` +
        `(campo "resumo.faixas") ou peça o tamanho — NUNCA responda como se estas ` +
        `${input.parcial.mostrados} fossem o catálogo inteiro.`,
    );
  }
  if (input.ignorados.length > 0) {
    avisos.push(
      `não há produto com ${input.ignorados.join(" nem ")} no catálogo desta loja. ` +
        "O que está aqui foi encontrado IGNORANDO esse número. Se ele era a capacidade, o " +
        "tamanho ou o modelo que a pessoa pediu, diga que a loja não tem essa opção — " +
        "NÃO responda o preço destes como se fossem o que ela pediu. Se era quantidade ou " +
        "orçamento, siga normalmente.",
    );
  }
  if (input.empate) {
    avisos.push(
      "mais de um produto casa igualmente o que a pessoa disse, e o preço deles é diferente. " +
        "Pergunte qual é antes de responder valor.",
    );
  }
  if (input.soRelacionadas === true) {
    avisos.push(
      "atenção: TUDO que voltou é acessório ou alternativa do pedido, nada é o produto em si. " +
        "NÃO apresente nenhum como se fosse o pedido — diga que não encontrou o item completo " +
        "e ofereça a alternativa deixando clara a diferença.",
    );
  }
  return avisos.join(" ");
}

export const crmSearchProducts: McpToolDefinition<typeof produtosInputShape> = {
  name: "crm_search_products",
  description:
    "Busca no catálogo da loja e devolve o PREÇO EXATO, o que está disponível e o código de cada " +
    "produto. Use SEMPRE que a pessoa perguntar preço, e responda com o valor que voltar aqui — " +
    "nunca com um valor que você lembra ou estima: preço errado dito a um cliente é promessa que a " +
    "loja terá de cumprir ou desfazer. " +
    "Passe o que a pessoa escreveu, do jeito que ela escreveu: a busca entende erro de digitação " +
    "('ifone') e acha por marca, categoria ou código. " +
    "⚠️ PRINCIPAL × ACESSÓRIO — cada produto pode voltar com `relacao: \"relacionada\"`: é um " +
    "acessório, peça ou combo do que foi pedido (cabo avulso para quem pediu vassoura, refil " +
    "para quem pediu rodo, pá com coletor + vassoura para quem pediu vassoura), NUNCA a resposta. " +
    "alternativa EXPLÍCITA ('não temos a vassoura, mas temos o cabo avulso por R$ X — quer?'). Se " +
    "a pessoa pediu o acessório pelo nome ('quero um cabo'), ele volta sem marcação: é o pedido. " +
    "⚠️ PERGUNTA DE CONTINUAÇÃO sem produto novo ('qual vocês têm?', 'e os preços?'): NÃO busque " +
    "o texto solto — repita o termo da sua busca anterior da conversa, que já tem o produto. " +
    "⚠️ SE VOLTAR MAIS DE UM produto com `empate: true`, NÃO escolha por conta própria — os dois " +
    "casam igualmente o que ela disse, e a diferença entre eles é de preço. Pergunte qual é. " +
    "Cada produto volta com `disponivel` (false = sem saldo no controle de estoque): apresente " +
    "todas as variações com preço, e para as marcadas false diga que confirma o estoque antes " +
    "de prometer. `total_encontrados` diz quantos casaram antes do corte do `limite`: se ele " +
    "for bem maior que a lista, NÃO afirme que são só aqueles — resuma por tamanho e pergunte " +
    "qual. Quando a lista for uma amostra, vem também `resumo`: `do_pedido` é quantas opções " +
    "existem de verdade, `mostrados` é quantas estão na lista e `faixas` agrupa por tamanho " +
    "(rolos/metragem) com preço e saldo. Use o `resumo.faixas` para responder \"temos N opções, " +
    "de 8 a 96 rolos\" — e NUNCA conte `parecidos`/`relacionados` como se fossem o pedido. " +
    "Lista vazia significa que a loja não tem esse item cadastrado: não invente, " +
    "ofereça consultar com a equipe.",
  inputSchema: produtosInputShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    // Traz os ativos da org e pontua em memória. A busca por token (palavra
    // difusa, número exato) não é exprimível num `ilike` — e é ela que impede o
    // 128GB de aparecer para quem pediu 256GB. O corte por org acontece no
    // banco, que é o que importa para o isolamento.
    //
    // ⚠️ O TETO PEDIDO NÃO ERA O TETO APLICADO. `supabase/config.toml:12`
    // declara `max_rows = 1000`: o PostgREST corta a resposta nesse número, e o
    // `.limit(2000)` que estava aqui nunca trouxe 2000 — trouxe no máximo 1000.
    // Por isso a truncagem NÃO pode ser deduzida de `linhas.length === limite`:
    // o corte é do servidor e o cliente não sabe qual é. Quem sabe é o `count`,
    // que a consulta passa a pedir — varredura parcial vira DADO, não palpite.
    //
    // E sem `ORDER BY` o Postgres devolve linhas ARBITRÁRIAS: a ordem é a que o
    // plano der, e muda com o tempo e com o vacuum. Numa loja acima do teto, o
    // produto pedido podia não estar no lote que veio, e a busca respondia "não
    // há nada com esse nome" para um produto que a loja TEM. (issue #480)
    // ⚠️ `count` é `number | null`, e o `null` NÃO significa zero: significa que
    // o servidor não disse quantos há (cabeçalho `Content-Range` ausente ou não
    // parseável — proxy, gateway, versão). A versão anterior fazia
    // `total = count ?? total` com `total` iniciado em 0, e a parada
    // `linhas.length >= total` virava `>= 0` — verdadeira já na primeira página.
    // Resultado: varria 1 página de uma loja de 3000, não achava, e ainda dizia
    // "não há nada com esse nome" com `varreduraParcial` FALSO, porque
    // `0 > 1000` é falso. O defeito da issue #480 voltava inteiro e em silêncio.
    //
    // Agora quem prova o fim é uma PÁGINA VAZIA, que é fato independente do
    // count: não há linha depois de `de`. O count, quando vem, só antecipa a
    // parada. E `varreduraParcial` passa a ser "não cheguei ao fim", em vez de
    // uma comparação com um total que pode nunca ter existido.
    const linhas: unknown[] = [];
    let total: number | null = null;
    let alcancouOFim = false;
    for (let pagina = 0; pagina < PAGINAS_MAXIMAS; pagina++) {
      const de = pagina * TAMANHO_DA_PAGINA;
      const { data: lote, error, count } = await ctx.supabase
        .from("catalog_products")
        .select(
          "id, codigo, nome, descricao, marca, categoria, preco_cents, moeda, controla_estoque, quantidade, ativo, destaque, preco_promocional_cents, promocao_ate",
          { count: "exact" },
        )
        .eq("organization_id", ctx.organizationId)
        .eq("ativo", true)
        // Ordem estável e única: o corte, quando houver, é reproduzível — e a
        // paginação por `range` só é correta sobre uma ordem determinística.
        .order("codigo", { ascending: true })
        .range(de, de + TAMANHO_DA_PAGINA - 1);

      if (error) throw new Error(`buscar_produtos_falhou: ${error.message}`);
      if (count !== null) total = count;
      const recebidas = lote ?? [];
      linhas.push(...recebidas);
      // Página vazia = não há mais nada. Vale mesmo sem count.
      if (recebidas.length === 0) {
        alcancouOFim = true;
        break;
      }
      // Com count, dá para parar sem gastar a ida que confirmaria o vazio —
      // que é o caso da esmagadora maioria das lojas, pequenas e numa página só.
      if (total !== null && linhas.length >= total) {
        alcancouOFim = true;
        break;
      }
    }

    const data = linhas;
    // A varredura foi parcial? Isso é o que separa "não achei no que varri" de
    // "a loja não tem" — e só a segunda pode ser dita ao cliente.
    const varreduraParcial = !alcancouOFim;

    type Linha = LinhaDoCatalogo;

    const { achados, ignorados } = buscarComRelaxamento((data ?? []) as Linha[], input.termo);

    // `controla_estoque` é o conserto de uma armadilha da versão anterior, que
    // filtrava por quantidade sempre: numa loja que não conta estoque (decant de
    // perfume, item sob encomenda) o catálogo INTEIRO ficava invisível.
    const disponiveis = input.somente_disponiveis
      ? achados.filter((a) => !a.produto.controla_estoque || a.produto.quantidade > 0)
      : achados;

    const topo = disponiveis.slice(0, input.limite);

    // A lista é uma AMOSTRA do que casou. O resumo é o que permite ao agente
    // responder "temos 8 opções de 8 a 96 rolos" em vez de apresentar as
    // primeiras como se fossem o catálogo inteiro (medido em 2026-11-09).
    const hoje = new Date().toISOString().slice(0, 10);
    const resumo = resumirFaixas(disponiveis, topo.filter((t) => t.relacao === 'direta').length, hoje);
    // Com uma opção só não há o que resumir: o resumo existe para a pergunta
    // ampla, onde a lista pode ser lida como o catálogo inteiro.
    const resumoUtil = resumo.do_pedido > 1 ? resumo : null;

    // §10 — diagnóstico da busca sem conteúdo privado: contagens e classificação,
    // nunca o termo cru além de um prefixo curto (pode carregar dado do cliente).
    logger.info('[mcp.crm_search_products]', {
      diretas: disponiveis.filter((a) => a.relacao === 'direta').length,
      relacionadas: disponiveis.filter((a) => a.relacao === 'relacionada').length,
      ignorados,
      total_encontrados: disponiveis.length,
      varredura_parcial: varreduraParcial,
    });

    if (topo.length === 0) {
      if (achados.length > 0) {
        return {
          produtos: [],
          mensagem:
            "esse produto existe no catálogo, mas está sem estoque. Não prometa: ofereça avisar quando chegar.",
        };
      }
      // Afirmar ausência exige ter varrido o catálogo inteiro. Sobre uma
      // amostra, a frase honesta é outra — e ela leva o agente a uma conduta
      // diferente com o cliente, que é o ponto.
      return {
        produtos: [],
        mensagem: varreduraParcial
          ? `não encontrei entre os ${linhas.length} produtos que consegui consultar, e o catálogo ` +
            `desta loja tem ${total}. NÃO diga que a loja não tem — diga que vai confirmar com a ` +
            "equipe. Se a pessoa souber o código ou o nome exato, peça: com ele a busca acha."
          : "não há nada com esse nome no catálogo da loja. Não invente preço — diga que vai confirmar com a equipe.",
      };
    }

    // Empate é o sinal de que a pessoa precisa escolher. Ex.: "iphone 15 pro 256"
    // casa o Pro e o Pro Max igualmente, e a diferença entre eles é o preço.
    const empate = topo.length > 1 && topo[0]!.nota === topo[1]!.nota;

    // Só alternativas: o pedido não tem correspondência direta no que voltou.
    // É o caso "só tem o cabo" — o modelo precisa DIZER isso, não apresentar o
    // cabo como vassoura.
    const soRelacionadas =
      topo.length > 0 && topo.every((t) => t.relacao === 'relacionada');

    const mensagem = avisosDaBusca({
      empate,
      ignorados,
      soRelacionadas,
      ...(resumoUtil !== null && resumoUtil.do_pedido > resumoUtil.mostrados
        ? { parcial: { do_pedido: resumoUtil.do_pedido, mostrados: resumoUtil.mostrados } }
        : {}),
    });

    return {
      // Total ANTES do corte do limite: sem ele o agente trata a amostra
      // como o catálogo ("tem 10 e 100 litros" para 47 opções de saco de
      // lixo, medido em 2026-10-15). Com o total ele resume por tamanho e
      // pergunta, em vez de afirmar sobre o que não viu.
      total_encontrados: disponiveis.length,
      // Presente só quando há corte. `do_pedido` separa o que a pessoa pediu
      // do que só parece (papel toalha para quem pediu papel higiênico) e do
      // que é acessório (o dispenser).
      ...(resumoUtil !== null ? { resumo: resumoUtil } : {}),
      produtos: topo.map(({ produto, relacao }) => {
        // Mesmo preço de vitrine da tela: promoção válida vence o base — uma
        // regra só, ou o agente anuncia um preço e o pedido cobra outro.
        const vitrine = precoDeVitrine(
          {
            preco_cents: produto.preco_cents,
            preco_promocional_cents: produto.preco_promocional_cents,
            promocao_ate: produto.promocao_ate,
          },
          new Date().toISOString().slice(0, 10),
        );
        // Ficha: o que o produto É, lido do cadastro (kit de 2 itens, peça de
        // reposição, medida, caixa com N). Sem ela o modelo decide "o que é
        // isto" só pelo nome em caixa alta — foi assim que "PÁ COM COLETOR +
        // VASSOURA" virou resposta para quem pediu vassoura. Custo: ~8
        // tokens, e só o que existe no cadastro.
        const ficha = fichaDoProduto({
          nome: produto.nome,
          descricao: produto.descricao,
          categoria: produto.categoria,
          marca: produto.marca,
        });
        return {
          codigo: produto.codigo,
          nome: produto.nome,
          preco: precoLegivel(vitrine.cents, produto.moeda),
          preco_cents: vitrine.cents,
          // Só o marcado viaja: `direta` é o default e não custa token. Quem lê
          // (modelo ou gate de identidade) trata ausência como direta.
          ...(relacao === 'relacionada' ? { relacao: 'relacionada' as const } : {}),
          ...(ficha.tipo !== 'simples' ? { tipo: ficha.tipo } : {}),
          ...(ficha.itens.length > 0 ? { itens: ficha.itens } : {}),
          ...(ficha.quantidadeEmbalagem !== null
            ? { embalagem: `${ficha.quantidadeEmbalagem} unidades` }
            : {}),
          ...(vitrine.emPromocao ? { em_promocao: true as const } : {}),
          ...(produto.marca ? { marca: produto.marca } : {}),
          // Descrição da LOJA quando existe (ela é dona da palavra do produto);
          // senão a gerada pela ficha, que é feita do que a loja cadastrou.
          ...((produto.descricao?.trim() || ficha.descricao)
            ? { descricao: produto.descricao?.trim() || ficha.descricao }
            : {}),
          disponivel: !produto.controla_estoque || produto.quantidade > 0,
        };
      }),
      empate,
      // Relaxamento é o irmão do empate: nos dois a busca sabe que a resposta
      // NÃO é exatamente o que foi pedido, e nos dois quem decide é a pessoa.
      // A diferença é o que falta — no empate, qual das opções; aqui, se o
      // número que sumiu importava.
      ...(ignorados.length > 0 ? { numeros_ignorados: ignorados } : {}),
      ...(mensagem ? { mensagem } : {}),
    };
  },
};

/**
 * Fotos do produto (base do trabalho em andamento do usuário, integrada aqui
 * com registro no catálogo + testes). Lê `product_images` pelo código — nunca
 * descreve foto que não viu, nunca inventa caminho.
 */
const fotosDoProdutoShape = {
  codigo: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .describe("o CÓDIGO do produto, como voltou em `crm_search_products` — nunca o nome"),
};

export const crmGetProductPhotos: McpToolDefinition<typeof fotosDoProdutoShape> = {
  name: "crm_get_product_photos",
  description:
    "Devolve as fotos CADASTRADAS de um produto do catálogo, pelo código. Use quando a pessoa " +
    "pedir foto, imagem ou 'manda foto'. Cada foto volta com `storage_path`. Para ENVIAR, use " +
    "`crm_send_product_photo` com o mesmo código (ela resolve a foto e manda) — nunca invente " +
    "caminho. Lista vazia = o produto não tem foto cadastrada: diga isso e ofereça mandar " +
    "quando tiver, nunca descreva foto que não viu.",
  inputSchema: fotosDoProdutoShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    const foto = await resolverFotoDoProduto(ctx.supabase, ctx.organizationId, input.codigo.trim());
    if (foto.found === false) return { fotos: [], mensagem: foto.mensagem };
    return {
      fotos: foto.fotos,
      ...(foto.fotos.length === 0 ? { mensagem: foto.mensagem } : {}),
    };
  },
};

/**
 * ENVIA a foto de um produto do catálogo na conversa do turno.
 *
 * Por que uma tool de envio em vez de `send_message` com anexo: o runtime
 * legado não tem tool de envio (manda pelo texto final), então anexo em
 * `send_message` só existiria no engine — dois caminhos com garantias
 * diferentes. Esta tool resolve (código → foto), valida e envia pelo handler
 * central nos DOIS runtimes, com a mesma idempotência. No engine ela é
 * BLOQUEADA de propósito (ver `BLOCKED_TOOL_IDS` em `edge/crm/mcp-tools.ts`):
 * lá o envio com legenda passa pela cadeia before_send; aqui, pelo handler
 * (opt-out, propriedade do caminho e sessão valem nos dois).
 */
const enviarFotoShape = {
  codigo: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .describe("o CÓDIGO do produto, como voltou em `crm_search_products` — nunca o nome"),
  legenda: z
    .string()
    .trim()
    .min(1)
    .max(300)
    .optional()
    .describe("legenda curta sob a foto; omita para usar o nome do produto"),
};



/** Motivo da recusa — vocabulário fechado para o modelo não inventar leitura. */
type MotivoDaRecusa = "sem_conversa" | "produto_desconhecido" | "sem_foto";

export const crmSendProductPhoto: McpToolDefinition<typeof enviarFotoShape> = {
  name: "crm_send_product_photo",
  description:
    "ENVIA a foto cadastrada de um produto na conversa atual. Use DEPOIS de " +
    "`crm_get_product_photos` confirmar que há foto — nunca sem consultar. Sem foto " +
    "cadastrada a tool recusa (motivo `sem_foto`): diga isso ao cliente em vez de " +
    "descrever foto que não viu. A legenda default é o nome do produto.",
  inputSchema: enviarFotoShape,
  category: "write",
  // Piso `ai_operator`, igual a qualquer envio ao cliente: a foto SAI do
  // sistema para o celular de um terceiro e não volta atrás. Um `agent`
  // logado não alcança esta tool.
  requiresRole: "ai_operator",
  requiresScope: "mcp:write",
  handler: async (input, ctx) => {
    // Destino vem DO RUNTIME (conversa do turno/run), nunca do payload: mirar
    // conversa pelo input permitiria ao modelo escolher outra conversa da org.
    const conversaId = ctx.conversationId ?? null;
    if (!conversaId) {
      return { sent: false, motivo: "sem_conversa" as MotivoDaRecusa };
    }
    const foto = await resolverFotoDoProduto(ctx.supabase, ctx.organizationId, input.codigo);
    if (foto.found === false || foto.fotos.length === 0) {
      const motivo: MotivoDaRecusa = foto.found === false ? "produto_desconhecido" : "sem_foto";
      return { sent: false, motivo, mensagem: foto.mensagem };
    }
    const primeira = foto.fotos[0]!;
    const extensao = primeira.storage_path.split(".").pop()?.toLowerCase();
    const mime =
      extensao === "png" ? "image/png" : extensao === "webp" ? "image/webp" : "image/jpeg";
    const message = await sendMessageHandler(
      ctx.supabase,
      { organization_id: ctx.organizationId, actor: ctx.actor, requestId: ctx.requestId },
      {
        conversation_id: conversaId,
        type: "image",
        body: input.legenda ?? foto.produto.nome,
        media_storage_path: primeira.storage_path,
        media_mime: mime,
        metadata: { idempotency_key: `foto-produto:${ctx.requestId}:${foto.produto.id}` },
      },
    );
    return { sent: true, message_id: message.id, status: message.status };
  },
};

// ---------------------------------------------------------------------------
// montar rascunho de pedido (ATT.txt F4 — a IA vende de verdade)
// ---------------------------------------------------------------------------

const montarPedidoShape = {
  contact_id: z.string().uuid().optional().describe("o cliente, quando você sabe quem é na conversa"),
  cliente_nome: z.string().trim().min(2).max(200).describe("nome do cliente para o cabeçalho do pedido"),
  itens: z
    .array(
      z.object({
        codigo: z.string().trim().min(1).max(60).describe("o CÓDIGO do produto, como voltou em `crm_search_products` — nunca o nome"),
        quantidade: z.number().int().min(1).max(1000),
      }),
    )
    .min(1)
    .max(20),
  observacoes: z.string().trim().max(2000).optional(),
};

export const commercialCreateOrder: McpToolDefinition<typeof montarPedidoShape> = {
  name: "commercial_create_order",
  description:
    "Monta o RASCUNHO de um pedido comercial a partir do que o cliente pediu na conversa. " +
    "Use quando o cliente confirmou os itens e as quantidades: a ferramenta cria o pedido como " +
    "RASCUNHO (origem ia) e devolve o número e o total para você mostrar e pedir a confirmação final. " +
    "RASCUNHO NÃO É VENDA: estoque não baixa de verdade para rascunho, e um humano aprova depois — " +
    "diga isso ao cliente ('deixei o pedido montado, o vendedor confirma já já'). " +
    "Passe CÓDIGOS vindos de `crm_search_products`, nunca nomes lembrados: código que não existe " +
    "é recusado e a recusa nomeia qual. Preço sai do catálogo, não do seu input — você não informa preço. " +
    "Se o cliente ainda está comparando opções, NÃO monte pedido: apresente os produtos primeiro.",
  inputSchema: montarPedidoShape,
  category: "write",
  // Piso `ai_operator`, não `agent`: criar pedido muda a casa (estoque
  // reservado, crédito consumido) e não é trabalho de atendente. `ai_operator`
  // vive só no token efêmero — nenhuma pessoa o alcança — e é o papel do
  // agente publicado, então a IA continua alcançando deliberadamente.
  requiresRole: "ai_operator",
  requiresScope: "mcp:write",
  handler: async (input, ctx) => {
    // Resolve códigos → produtos (match exato no código da org). Nome não
    // resolve: nome é ambíguo e preço errado é promessa.
    const codigos = [...new Set(input.itens.map((i) => i.codigo))];
    const { data: prods, error } = await ctx.supabase
      .from("catalog_products")
      .select("id, codigo, preco_cents")
      .eq("organization_id", ctx.organizationId)
      .eq("ativo", true)
      .in("codigo", codigos);
    if (error) throw new Error(`montar_pedido_falhou: ${error.message}`);
    const porCodigo = new Map(((prods ?? []) as { id: string; codigo: string; preco_cents: number }[]).map((p) => [p.codigo, p]));
    const faltando = codigos.find((c) => !porCodigo.has(c));
    if (faltando) {
      return {
        rascunho: false,
        motivo: "codigo_desconhecido",
        mensagem: `não há produto com código "${faltando}" no catálogo. Confira com \`crm_search_products\` e tente de novo — não chute outro código.`,
      };
    }

    const resultado = await criarPedidoComercial(ctx.supabase, ctx.supabase, {
      orgId: ctx.organizationId,
      userId: null,
      // IA nunca ignora trava comercial: sem estoque ou sem crédito, o
      // rascunho volta recusado e você explica ao cliente.
      podeIgnorar: false,
    }, {
      contact_id: input.contact_id ?? null,
      cliente_nome: input.cliente_nome,
      status: "rascunho",
      origem: "ia",
      moeda: "BRL",
      desconto_cents: 0,
      frete_cents: 0,
      modalidade_frete: "retirada",
      ignorar_preco: false,
      ignorar_estoque: false,
      ignorar_credito: false,
      ...(input.observacoes ? { observacoes: input.observacoes } : {}),
      itens: input.itens.map((i) => {
        const p = porCodigo.get(i.codigo);
        return {
          product_id: p ? p.id : null,
          quantidade: i.quantidade,
          preco_unit_cents: p ? p.preco_cents : 0,
          desconto_pct: 0,
        };
      }),
    });

    if (!resultado.ok) {
      return {
        rascunho: false,
        motivo: resultado.code,
        mensagem: resultado.message + " Explique ao cliente com suas palavras e ofereça alternativa.",
      };
    }

    const pedido = resultado.pedido as { numero: number; total_cents: number; id: string };
    const total = (pedido.total_cents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 });
    return {
      rascunho: true,
      numero: `PED-${String(pedido.numero).padStart(4, "0")}`,
      total: `R$ ${total}`,
      itens: resultado.itens,
      mensagem:
        "Rascunho montado — mostre número e total ao cliente e peça a confirmação. " +
        "Avise que um vendedor confere e aprova em seguida.",
    };
  },
};

// ---------------------------------------------------------------------------
// pedidos da loja (paginado) — leitura para o relatório e o atendimento
// ---------------------------------------------------------------------------

const listOrdersInputShape = {
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .describe("Data inicial AAAA-MM-DD (default hoje no fuso da organização)."),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .describe("Data final AAAA-MM-DD, inclusive (default o mesmo dia de from)."),
  status: z.string().trim().min(1).max(40).optional().describe("Filtra pelo status do pedido."),
  limit: z.number().int().min(1).max(50).optional(),
  cursor: z.string().max(300).optional().describe("Cursor opaco devolvido pela página anterior."),
};

function cursorDePedido(p: { ordered_at: string; id: string }): string {
  return Buffer.from(JSON.stringify({ t: p.ordered_at, id: p.id })).toString("base64url");
}

function lerCursor(cursor: string): { t: string; id: string } | null {
  try {
    const v = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as { t?: unknown; id?: unknown };
    return typeof v.t === "string" && typeof v.id === "string" ? { t: v.t, id: v.id } : null;
  } catch {
    return null;
  }
}

async function fusoDaOrganizacao(supabase: McpContext["supabase"], orgId: string): Promise<string> {
  const { data } = await supabase.from("organizations").select("timezone").eq("id", orgId).maybeSingle();
  return fusoValido((data as unknown as { timezone?: string | null } | null)?.timezone ?? null);
}

export const crmListOrders: McpToolDefinition<typeof listOrdersInputShape> = {
  name: "crm_list_orders",
  description:
    "Lista pedidos da loja por período, do mais recente para o mais antigo, com status, valor, forma de pagamento, " +
    "situação de entrega e contato. Paginada por cursor; devolve resumo da página. Nunca aceita organização no input.",
  inputSchema: listOrdersInputShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    const fuso = await fusoDaOrganizacao(ctx.supabase, ctx.organizationId);
    const hoje = diaNoFuso(new Date().toISOString(), fuso);
    const from = input.from ?? hoje;
    const to = input.to ?? from;
    if (from > to) throw new Error("periodo_invalido: from é depois de to");
    // O dia é o do fuso da org, não o de UTC: às 23h de São Paulo ainda é hoje,
    // mesmo que em UTC já seja amanhã. `ate` é exclusivo (início do dia seguinte).
    const janela = extremosDoPeriodo(from, to, fuso);
    if (!janela.de || !janela.ate) throw new Error("data_invalida: use um dia existente em AAAA-MM-DD");

    const limite = input.limit ?? 20;
    let q = ctx.supabase
      .from("orders")
      .select(
        "id, ordered_at, status, total_cents, payment_method, fulfillment_status, contact_id, contacts(display_name, name)",
      )
      .eq("organization_id", ctx.organizationId)
      .gte("ordered_at", janela.de)
      .lt("ordered_at", janela.ate)
      .order("ordered_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(limite + 1);
    if (input.status) q = q.eq("status", input.status);
    if (input.cursor) {
      const cursor = lerCursor(input.cursor);
      if (!cursor) throw new Error("cursor_invalido");
      q = q.or(`ordered_at.lt.${cursor.t},and(ordered_at.eq.${cursor.t},id.lt.${cursor.id})`);
    }

    const { data, error } = await q;
    if (error) throw new Error(`listar_pedidos_falhou: ${error.message}`);
    const linhas = (data ?? []) as unknown as {
      id: string;
      ordered_at: string;
      status: string;
      total_cents: number;
      payment_method: string | null;
      fulfillment_status: string | null;
      contact_id: string | null;
      contacts: { display_name: string | null; name: string | null } | null;
    }[];
    const temMais = linhas.length > limite;
    const pagina = temMais ? linhas.slice(0, limite) : linhas;
    return {
      pedidos: pagina.map((p) => ({
        id: p.id,
        ordered_at: p.ordered_at,
        status: p.status,
        total_cents: p.total_cents,
        payment_method: p.payment_method,
        fulfillment_status: p.fulfillment_status,
        contato: p.contact_id
          ? {
              id: p.contact_id,
              nome: p.contacts?.display_name?.trim() || p.contacts?.name?.trim() || null,
            }
          : null,
      })),
      resumo: {
        qtd: pagina.length,
        total_cents: pagina.reduce((s, p) => s + (p.total_cents ?? 0), 0),
      },
      next_cursor: temMais && pagina.length > 0 ? cursorDePedido(pagina[pagina.length - 1]!) : null,
      janela: { from, to, timezone: fuso },
    };
  },
};

// ---------------------------------------------------------------------------
// estoque (sem custo)
// ---------------------------------------------------------------------------

const stockInputShape = {
  low_only: z.boolean().optional().default(false),
  limiar: z.number().int().min(0).max(1_000_000).optional().default(5),
  limit: z.number().int().min(1).max(100).optional().default(20),
};

export const crmStockSummary: McpToolDefinition<typeof stockInputShape> = {
  name: "crm_stock_summary",
  description:
    "Resume o estoque controlado da loja: SKUs controlados, unidades, zerados e abaixo do limiar, com itens " +
    "(código, nome, quantidade). Nunca devolve custo nem preço de compra.",
  inputSchema: stockInputShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    const { data, error } = await ctx.supabase
      .from("catalog_products")
      .select("codigo, nome, quantidade, estoque_minimo")
      .eq("organization_id", ctx.organizationId)
      .eq("controla_estoque", true)
      .eq("ativo", true)
      .order("quantidade", { ascending: true })
      .order("codigo", { ascending: true });
    if (error) throw new Error(`listar_estoque_falhou: ${error.message}`);

    const todos = ((data ?? []) as unknown as {
      codigo: string;
      nome: string;
      quantidade: number | null;
      estoque_minimo: number | null;
    }[]).map((p) => ({
      codigo: p.codigo,
      nome: p.nome,
      quantidade: p.quantidade ?? 0,
    }));
    const limiar = input.limiar;
    const itens = (input.low_only ? todos.filter((p) => p.quantidade < limiar) : todos).slice(0, input.limit);
    return {
      skus_controlados: todos.length,
      unidades_total: todos.reduce((s, p) => s + p.quantidade, 0),
      zerados: todos.filter((p) => p.quantidade <= 0).length,
      abaixo_do_limiar: todos.filter((p) => p.quantidade < limiar).length,
      limiar,
      itens,
    };
  },
};

// ---------------------------------------------------------------------------
// relatório diário
// ---------------------------------------------------------------------------

const dailyInputShape = {
  data: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .describe("Dia AAAA-MM-DD (default hoje no fuso da organização)."),
};

/** "1.234,56" ou "1234.56" → centavos; null se não der para ler. */
function centavosDoXml(valor: string | undefined): number | null {
  if (!valor) return null;
  const limpo = valor.replace(/[^\d.,-]/g, "");
  if (!limpo) return null;
  const normalizado = limpo.includes(",")
    ? limpo.replace(/\./g, "").replace(",", ".")
    : limpo;
  const n = Number(normalizado);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

function impostosDoXml(xml: string | null): { cents: number | null; motivo: string | null } {
  if (!xml) return { cents: null, motivo: "xml_ausente" };
  const bloco = /<ICMSTot>([\s\S]*?)<\/ICMSTot>/.exec(xml)?.[1];
  if (!bloco) return { cents: null, motivo: "xml_sem_ICMSTot" };
  const campos = ["vICMS", "vIPI", "vPIS", "vCOFINS"] as const;
  let soma = 0;
  for (const campo of campos) {
    const valor = new RegExp(`<${campo}>([^<]+)</${campo}>`).exec(bloco)?.[1];
    const cents = centavosDoXml(valor);
    if (cents === null) return { cents: null, motivo: `xml_sem_${campo}` };
    soma += cents;
  }
  return { cents: soma, motivo: null };
}

export const crmDailyReport: McpToolDefinition<typeof dailyInputShape> = {
  name: "crm_daily_report",
  description:
    "Monta o relatório do dia: atividade (pedidos, notas, clientes novos, conversas), vendas por cidade e forma " +
    "de pagamento, mês até agora, notas com impostos do XML e campanhas. Devolve a fonte e a janela usadas; " +
    "campo sem dado vem zerado ou null com motivo, nunca estimado.",
  inputSchema: dailyInputShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    const fuso = await fusoDaOrganizacao(ctx.supabase, ctx.organizationId);
    const data = input.data ?? diaNoFuso(new Date().toISOString(), fuso);
    // Janela do dia NO FUSO da organização: às 23h de São Paulo ainda é hoje,
    // mesmo que o UTC já tenha virado. Sem isto, o relatório das 18h (21h UTC)
    // conta o dia certo, mas o pedido das 23h caía fora do dia seguinte.
    const janela = janelaDoDia(data, fuso);
    if (!janela) throw new Error("data_invalida: use um dia existente em AAAA-MM-DD");
    const inicio = janela.de;
    const fim = janela.ate;
    const mes = data.slice(0, 7);
    // Mesma correção no acumulado do mês: os limites do mês são os da parede
    // local, não a meia-noite UTC (que incluiria 3h do mês anterior e perderia
    // as 3h finais do último dia).
    const janelaMes = intervaloDoMesNoFuso(mes, fuso);
    const inicioMes = janelaMes.inicio;
    const fimMes = janelaMes.fim;

    const [
      { data: pedidosDia, error: erroPedidos },
      { count: clientesNovos },
      { count: conversasAtendidas },
      { data: notas, error: erroNotas },
      { data: campanhas },
      { data: fila },
      { data: mesPedidos },
    ] = await Promise.all([
      ctx.supabase
        .from("orders")
        .select("id, total_cents, payment_method, contact_id, contacts(cidade, uf)")
        .eq("organization_id", ctx.organizationId)
        .gte("ordered_at", inicio)
        .lt("ordered_at", fim),
      ctx.supabase
        .from("contacts")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", ctx.organizationId)
        .gte("created_at", inicio)
        .lt("created_at", fim),
      ctx.supabase
        .from("conversations")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", ctx.organizationId)
        .gte("last_outbound_at", inicio)
        .lt("last_outbound_at", fim),
      ctx.supabase
        .from("invoices")
        .select("status, total_cents, xml")
        .eq("organization_id", ctx.organizationId)
        .gte("created_at", inicio)
        .lt("created_at", fim),
      ctx.supabase
        .from("automatic_sales_campaigns")
        .select("cidade, uf, status")
        .eq("organization_id", ctx.organizationId)
        .eq("status", "active"),
      ctx.supabase
        .from("automatic_sales_queue")
        .select("contact_id")
        .eq("organization_id", ctx.organizationId)
        .eq("dia", data),
      ctx.supabase
        .from("commercial_orders")
        .select("total_cents, status")
        .eq("organization_id", ctx.organizationId)
        .gte("created_at", inicioMes)
        .lt("created_at", fimMes),
    ]);
    if (erroPedidos) throw new Error(`ler_pedidos_falhou: ${erroPedidos.message}`);
    if (erroNotas) throw new Error(`ler_notas_falhou: ${erroNotas.message}`);

    const pedidos = (pedidosDia ?? []) as unknown as {
      total_cents: number;
      payment_method: string | null;
      contact_id: string | null;
      contacts: { cidade: string | null; uf: string | null } | null;
    }[];
    const totalVendas = pedidos.reduce((s, p) => s + (p.total_cents ?? 0), 0);
    const porCidade = new Map<string, { cidade: string; total_cents: number; qtd: number }>();
    const porForma = new Map<string, { forma: string; total_cents: number; qtd: number }>();
    for (const p of pedidos) {
      const cidade = p.contacts?.cidade?.trim() || "Sem cidade";
      const c = porCidade.get(cidade) ?? { cidade, total_cents: 0, qtd: 0 };
      c.total_cents += p.total_cents ?? 0;
      c.qtd += 1;
      porCidade.set(cidade, c);
      const forma = p.payment_method?.trim() || "Sem forma";
      const f = porForma.get(forma) ?? { forma, total_cents: 0, qtd: 0 };
      f.total_cents += p.total_cents ?? 0;
      f.qtd += 1;
      porForma.set(forma, f);
    }

    const listaNotas = (notas ?? []) as unknown as { status: string; total_cents: number; xml: string | null }[];
    const porStatusNota = new Map<string, { status: string; qtd: number; total_cents: number }>();
    let impostos = 0;
    let impostosMotivo: string | null = null;
    for (const n of listaNotas) {
      const s = porStatusNota.get(n.status) ?? { status: n.status, qtd: 0, total_cents: 0 };
      s.qtd += 1;
      s.total_cents += n.total_cents ?? 0;
      porStatusNota.set(n.status, s);
      const imp = impostosDoXml(n.xml);
      if (imp.cents === null) impostosMotivo = imp.motivo;
      else impostos += imp.cents;
    }

    const listaCampanhas = (campanhas ?? []) as unknown as { cidade: string; uf: string | null; status: string }[];
    const campanhasPorCidade = new Map<string, { cidade: string; uf: string | null; qtd: number }>();
    for (const c of listaCampanhas) {
      const chave = `${c.cidade}|${c.uf ?? ""}`;
      const item = campanhasPorCidade.get(chave) ?? { cidade: c.cidade, uf: c.uf, qtd: 0 };
      item.qtd += 1;
      campanhasPorCidade.set(chave, item);
    }
    const abordados = new Set(
      ((fila ?? []) as unknown as { contact_id: string | null }[]).map((f) => f.contact_id).filter(Boolean),
    );

    const mesValido = ((mesPedidos ?? []) as unknown as { total_cents: number; status: string }[]).filter(
      (p) => contaComoVenda(p.status),
    );

    return {
      data,
      timezone: fuso,
      atividade: {
        pedidos_criados: pedidos.length,
        notas_emitidas: listaNotas.length,
        clientes_novos: clientesNovos ?? 0,
        conversas_atendidas: conversasAtendidas ?? 0,
      },
      vendas: {
        total_cents: totalVendas,
        qtd: pedidos.length,
        por_cidade: [...porCidade.values()].sort((a, b) => b.total_cents - a.total_cents),
        por_forma_pagamento: [...porForma.values()].sort((a, b) => b.total_cents - a.total_cents),
      },
      mes_ate_agora: {
        total_cents: mesValido.reduce((s, p) => s + p.total_cents, 0),
        qtd: mesValido.length,
      },
      notas: {
        qtd: listaNotas.length,
        total_cents: listaNotas.reduce((s, n) => s + n.total_cents, 0),
        impostos_cents: impostosMotivo ? null : impostos,
        impostos_motivo: impostosMotivo,
        por_status: [...porStatusNota.values()],
      },
      campanhas: {
        ativas: listaCampanhas.length,
        por_cidade: [...campanhasPorCidade.values()],
        contatos_abordados_hoje: abordados.size,
      },
      fonte: {
        atividade: "orders/contacts/conversations/invoices/automatic_sales_*",
        vendas: "orders",
        mes_ate_agora: "commercial_orders (home)",
        notas: "invoices (XML ICMSTot)",
      },
      janela: { data, inicio, fim, timezone: fuso },
    };
  },
};
