import type { AgregadosIndicadores } from "@/lib/comercial/contexto-indicadores";
import { comoMoeda } from "@/lib/format/moeda";

/**
 * CATÁLOGO FECHADO DE MÉTRICAS (O-08 / Plano 05).
 *
 * A pergunta livre NUNCA vira SQL nem chamada a provedor: ela é classificada
 * contra um catálogo fixo e os números vêm de `agregadosDoMes` — a mesma fonte
 * do painel de Indicadores. Fora do catálogo a resposta é "não sei"; nunca uma
 * estimativa. O texto do usuário não entra em log (a rota guarda hash +
 * metadados).
 *
 * As definições abaixo são as que o código já aplica (`contaComoVenda`,
 * `agregadosDoMes`, `carteira.ts`). Nenhuma regra de negócio nova nasceu aqui.
 */
export interface GraficoDoCatalogo {
  tipo: "barras" | "pizza" | "linha";
  titulo: string;
  dados: { rotulo: string; valor_cents: number }[];
}

export interface MetricaDoCatalogo {
  id: string;
  rotulo: string;
  definicao: string;
  fonte: string;
}

export interface RespostaDoCatalogo {
  resposta: string;
  grafico: GraficoDoCatalogo | null;
  metrica: MetricaDoCatalogo | null;
  periodo: { ano_mes: string; rotulo: string; fonte: string };
  status: "respondida" | "sem_dado" | "fora_do_catalogo";
}

export interface ContextoDoCatalogo {
  agregados: AgregadosIndicadores;
  /** Nome por vendedor_user_id; ausente cai no id curto. */
  nomesDosVendedores?: Map<string, string | null>;
}

const FONTE = "Indicadores — agregados do mês";
type IdDoCatalogo =
  | "vendido_mes"
  | "pedidos_mes"
  | "ticket_medio"
  | "faturado"
  | "nao_faturado"
  | "comparar_faturado"
  | "meta"
  | "ranking_vendedores"
  | "carteira"
  | "positivacao"
  | "curva_abc";

const DESCRICAO_DO_CATALOGO =
  "Consigo responder apenas sobre: vendido no mês, pedidos no mês, ticket médio, faturado, não faturado, comparação faturado × não faturado, meta do mês, ranking de vendedores, carteira de clientes, positivação e curva ABC.";

function normalizar(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function rotuloDoPeriodo(anoMes: string): string {
  const [ano, mes] = anoMes.split("-");
  return ano && mes ? `${mes}/${ano}` : anoMes;
}

function pct(valor: number): string {
  return new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 }).format(valor);
}

function metrica(
  id: IdDoCatalogo,
  rotulo: string,
  definicao: string,
): MetricaDoCatalogo {
  return { id, rotulo, definicao, fonte: FONTE };
}

function respostaDoPeriodo(ag: AgregadosIndicadores) {
  return {
    ano_mes: ag.mes,
    rotulo: rotuloDoPeriodo(ag.mes),
    fonte: FONTE,
  };
}

/**
 * Classifica a pergunta contra o catálogo fechado. A ordem das regras resolve
 * colisões ("quanto vendi" × "quem vendeu mais"; "faturado" × "não faturado").
 */
function contemTermo(texto: string, termo: string): boolean {
  const alvo = normalizar(termo).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!alvo) return false;
  return new RegExp(`(?<![a-z0-9])${alvo}(?![a-z0-9])`).test(texto);
}

export function identificarMetrica(pergunta: string): IdDoCatalogo | null {
  const q = normalizar(pergunta).replace(/[?!.,;:]/g, " ");
  // Fronteira de palavra: "metalurgica" não pode casar com "meta".
  const tem = (...termos: string[]) => termos.some((t) => contemTermo(q, t));

  // Fora do catálogo: produto/nota fiscal não têm métrica aqui; nunca virar
  // ranking por colisão com "mais vendeu".
  if (tem("produto", "produtos", "nota fiscal", "notas", "nfe")) return null;
  if (
    tem("faturado") &&
    (tem("nao faturado") || tem("comparar", "compare", "compara", "comparacao", "comparando") || tem("x"))
  ) {
    return "comparar_faturado";
  }
  if (tem("quem vendeu", "ranking", "vendedor", "vendedores", "mais vendeu")) {
    return "ranking_vendedores";
  }
  if (tem("carteira", "carteiras")) return "carteira";
  if (tem("positivacao", "positivaram") || (tem("clientes") && tem("compraram", "compras", "base"))) {
    return "positivacao";
  }
  if (tem("curva abc", "abc")) return "curva_abc";
  if (tem("meta", "metas")) return "meta";
  if (tem("ticket", "medio por pedido", "media por pedido")) return "ticket_medio";
  if (tem("nao faturado", "nao-faturado")) return "nao_faturado";
  if (tem("faturado")) return "faturado";
  if (tem("quantos pedidos", "qtd pedidos", "quantidade de pedidos", "numero de pedidos", "pedidos no mes")) {
    return "pedidos_mes";
  }
  if (tem("vendi", "vendido", "vendidos", "vendas", "vendeu", "faturamento", "total vendido")) {
    return "vendido_mes";
  }
  if (tem("pedido", "pedidos")) return "pedidos_mes";
  return null;
}

export function responderPerguntaDoCatalogo(
  pergunta: string,
  ctx: ContextoDoCatalogo,
): RespostaDoCatalogo {
  const { agregados: ag } = ctx;
  const periodo = respostaDoPeriodo(ag);
  const id = identificarMetrica(pergunta);

  if (id === null) {
    return {
      resposta: `Não sei responder essa pergunta: esse indicador não está no catálogo fechado desta tela. ${DESCRICAO_DO_CATALOGO}`,
      grafico: null,
      metrica: null,
      periodo,
      status: "fora_do_catalogo",
    };
  }

  switch (id) {
    case "vendido_mes": {
      return {
        resposta: `No período ${periodo.rotulo}, o total vendido foi ${comoMoeda(ag.vendidoMes, "BRL")}, em ${ag.qtdMes} pedido(s) que contam como venda (rascunho e cancelado ficam de fora).`,
        grafico: {
          tipo: "barras",
          titulo: `Vendido em ${periodo.rotulo}`,
          dados: [{ rotulo: periodo.rotulo, valor_cents: ag.vendidoMes }],
        },
        metrica: metrica(
          "vendido_mes",
          "Vendido no mês",
          "Soma dos pedidos que contam como venda no mês selecionado (exclui rascunho e cancelado).",
        ),
        periodo,
        status: "respondida",
      };
    }
    case "pedidos_mes": {
      return {
        resposta: `No período ${periodo.rotulo}, houve ${ag.qtdMes} pedido(s) que contam como venda.`,
        grafico: null,
        metrica: metrica(
          "pedidos_mes",
          "Pedidos no mês",
          "Quantidade de pedidos que contam como venda no mês selecionado (exclui rascunho e cancelado).",
        ),
        periodo,
        status: "respondida",
      };
    }
    case "ticket_medio": {
      const ticket = ag.qtdMes > 0 ? Math.round(ag.vendidoMes / ag.qtdMes) : 0;
      return {
        resposta: `O ticket médio do período ${periodo.rotulo} é ${comoMoeda(ticket, "BRL")} (${ag.qtdMes} pedido(s) que contam como venda).`,
        grafico: null,
        metrica: metrica(
          "ticket_medio",
          "Ticket médio",
          "Vendido no mês dividido pela quantidade de pedidos que contam como venda; zero quando não há pedido válido.",
        ),
        periodo,
        status: "respondida",
      };
    }
    case "faturado": {
      return {
        resposta: `No período ${periodo.rotulo}, o faturado foi ${comoMoeda(ag.faturado, "BRL")}.`,
        grafico: {
          tipo: "barras",
          titulo: `Faturado em ${periodo.rotulo}`,
          dados: [{ rotulo: "Faturado", valor_cents: ag.faturado }],
        },
        metrica: metrica(
          "faturado",
          "Faturado no mês",
          "Soma dos pedidos que contam como venda no mês selecionado com status faturado.",
        ),
        periodo,
        status: "respondida",
      };
    }
    case "nao_faturado": {
      return {
        resposta: `No período ${periodo.rotulo}, o não faturado foi ${comoMoeda(ag.naoFaturado, "BRL")}.`,
        grafico: {
          tipo: "barras",
          titulo: `Não faturado em ${periodo.rotulo}`,
          dados: [{ rotulo: "Não faturado", valor_cents: ag.naoFaturado }],
        },
        metrica: metrica(
          "nao_faturado",
          "Não faturado no mês",
          "Soma dos demais pedidos que contam como venda no mês selecionado (status diferente de faturado).",
        ),
        periodo,
        status: "respondida",
      };
    }
    case "comparar_faturado": {
      return {
        resposta: `No período ${periodo.rotulo}: faturado ${comoMoeda(ag.faturado, "BRL")} e não faturado ${comoMoeda(ag.naoFaturado, "BRL")}.`,
        grafico: {
          tipo: "barras",
          titulo: `Faturado × não faturado em ${periodo.rotulo}`,
          dados: [
            { rotulo: "Faturado", valor_cents: ag.faturado },
            { rotulo: "Não faturado", valor_cents: ag.naoFaturado },
          ],
        },
        metrica: metrica(
          "comparar_faturado",
          "Faturado × não faturado",
          "Compara os pedidos que contam como venda no mês pelo status: faturado e os demais status válidos (não faturado).",
        ),
        periodo,
        status: "respondida",
      };
    }
    case "meta": {
      const meta = ag.metaLoja;
      if (meta == null) {
        return {
          resposta: `Não há meta cadastrada para a loja no período ${periodo.rotulo}.`,
          grafico: null,
          metrica: metrica(
            "meta",
            "Meta do mês",
            "Meta da loja cadastrada para o mês selecionado.",
          ),
          periodo,
          status: "sem_dado",
        };
      }
      return {
        resposta: `A meta da loja no período ${periodo.rotulo} é ${comoMoeda(meta, "BRL")}.`,
        grafico: {
          tipo: "barras",
          titulo: `Meta em ${periodo.rotulo}`,
          dados: [{ rotulo: "Meta", valor_cents: meta }],
        },
        metrica: metrica(
          "meta",
          "Meta do mês",
          "Meta da loja cadastrada para o mês selecionado.",
        ),
        periodo,
        status: "respondida",
      };
    }
    case "ranking_vendedores": {
      const top = [...ag.ranking].sort((a, b) => b.total - a.total).slice(0, 5);
      if (top.length === 0) {
        return {
          resposta: `Não há vendas com vendedor no período ${periodo.rotulo}.`,
          grafico: null,
          metrica: metrica(
            "ranking_vendedores",
            "Ranking de vendedores",
            "Total vendido no mês por vendedor (pedidos que contam como venda), do maior para o menor.",
          ),
          periodo,
          status: "sem_dado",
        };
      }
      const dados = top.map((r) => ({
        rotulo:
          r.vendedorId === "sem_vendedor"
            ? "Sem vendedor"
            : (ctx.nomesDosVendedores?.get(r.vendedorId)?.trim() || r.vendedorId.slice(0, 8)),
        valor_cents: r.total,
      }));
      return {
        resposta: `Quem mais vendeu no período ${periodo.rotulo}: ${dados
          .map((d, i) => `${i + 1}º ${d.rotulo} — ${comoMoeda(d.valor_cents, "BRL")}`)
          .join("; ")}.`,
        grafico: {
          tipo: "barras",
          titulo: `Ranking de vendedores — ${periodo.rotulo}`,
          dados,
        },
        metrica: metrica(
          "ranking_vendedores",
          "Ranking de vendedores",
          "Total vendido no mês por vendedor (pedidos que contam como venda), do maior para o menor, limitado aos cinco primeiros.",
        ),
        periodo,
        status: "respondida",
      };
    }
    case "carteira": {
      const c = ag.carteira;
      return {
        resposta: `Carteira atual (retrato de hoje, independente do mês selecionado): ${c.ativos} ativo(s), ${c.inativosRecentes} inativo(s) recente(s), ${c.inativosAntigos} inativo(s) antigo(s) e ${c.prospects} prospect(s). O ciclo médio de compra usado é de ${c.cicloDias} dias.`,
        grafico: null,
        metrica: metrica(
          "carteira",
          "Situação da carteira",
          "Retrato de hoje, não do mês selecionado. Ativo: comprou há menos de dois ciclos médios; inativo recente: entre dois e três ciclos; inativo antigo: três ciclos ou mais; prospect: contato sem compra na base observada.",
        ),
        periodo,
        status: "respondida",
      };
    }
    case "positivacao": {
      const p = ag.positivacao;
      return {
        resposta: `Positivação no período ${periodo.rotulo}: ${p.compraram} cliente(s) compraram (novos: ${p.novos}, ativos: ${p.ativos}, inativos recentes: ${p.inativosRecentes}, inativos antigos: ${p.inativosAntigos}); base de ativos no mês anterior: ${p.base}; positivação: ${pct(p.pct)}%.`,
        grafico: null,
        metrica: metrica(
          "positivacao",
          "Positivação do mês",
          "Clientes distintos que compraram no mês, classificados pela compra anterior; percentual = ativos ÷ ativos no fim do mês anterior.",
        ),
        periodo,
        status: "respondida",
      };
    }
    case "curva_abc": {
      if (ag.abc.length === 0) {
        return {
          resposta: `Não há faturamento suficiente para a curva ABC na janela iniciada 13 meses antes de ${periodo.rotulo} e que vai até hoje.`,
          grafico: null,
          metrica: metrica(
            "curva_abc",
            "Curva ABC de clientes",
            "Distribuição do faturamento da janela iniciada 13 meses antes do mês selecionado e que vai até hoje por faixa de cliente (mesmo cálculo do painel).",
          ),
          periodo,
          status: "sem_dado",
        };
      }
      return {
        resposta: `Curva ABC (janela iniciada 13 meses antes de ${periodo.rotulo} e que vai até hoje): ${ag.abc
          .map((f) => `${f.faixa} — ${f.clientes} cliente(s), ${comoMoeda(f.cents, "BRL")}`)
          .join("; ")}.`,
        grafico: {
          tipo: "barras",
          titulo: `Curva ABC — janela iniciada 13 meses antes de ${periodo.rotulo} até hoje`,
          dados: ag.abc.map((f) => ({ rotulo: f.faixa, valor_cents: f.cents })),
        },
        metrica: metrica(
          "curva_abc",
          "Curva ABC de clientes",
          "Distribuição do faturamento da janela iniciada 13 meses antes do mês selecionado e que vai até hoje por faixa de cliente (mesmo cálculo do painel).",
        ),
        periodo,
        status: "respondida",
      };
    }
  }
}
