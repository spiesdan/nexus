import type { SupabaseClient } from "@supabase/supabase-js";

import {
  cicloMedioDias,
  curvaABC,
  positivacaoDoMes,
  situacaoDaCarteira,
  type PositivacaoDoMes,
} from "./carteira";
import { contaComoVenda } from "./dashboard";
import {
  diaNoFuso,
  serieDiariaDoMes,
  totaisDoMes,
  vendasPorVendedor,
} from "./inteligencia";
import { carregarJanelaDeVendas, carregarUltimasComprasAntes } from "./janela";

/**
 * AGREGADOS DO MÊS — fonte única do painel Indicadores e do Indicador IA.
 *
 * A página (`app/app/indicadores/page.tsx`) e o endpoint de perguntas
 * (`POST /api/v1/indicadores/perguntar`) lêem daqui: dois leitores, um
 * cálculo — divergir os dois seria o painel dizer um número e a IA outro.
 */
export interface AgregadosIndicadores {
  mes: string;
  vendidoMes: number;
  qtdMes: number;
  /** `qtd` é a contagem do dia; o painel usa só `cents`, o resumo MCP usa os dois. */
  serieDiaria: { dia: string; cents: number; qtd: number }[];
  metaLoja: number | null;
  metasVendedores: Record<string, number>;
  ranking: { vendedorId: string; total: number; qtd: number; ticket: number; clientes: number }[];
  carteira: { ativos: number; inativosRecentes: number; inativosAntigos: number; prospects: number; cicloDias: number };
  positivacao: PositivacaoDoMes;
  abc: { faixa: string; clientes: number; cents: number }[];
  faturado: number;
  naoFaturado: number;
  /** Séries diárias de meses de comparação (mesmo filtro de vendedor). */
  seriesExtras: Record<string, { dia: string; cents: number }[]>;
}

// Teto de LINHAS da janela — o corte de segurança, não o corte do período. O
// período já vem de fora em `inicioJanela` (14 meses no painel E na home desde
// que a legenda passou a ligar "Mês passado"/"Ano passado" na home), e é ele
// que define o que entra; o teto existe para o pico medido no dev-server.log
// (10s de application-code carregando dezenas de milhares de pedidos) não virar
// 5 rajadas de 1000 por request. Em 5 mil cabe UMA rajada paralela (5 × 1000) —
// metade do roundtrip de antes. Se o teto estourar, `cortado` sobe na tela; a
// leitura sai da mais recente para a mais antiga (lib/comercial/janela.ts), então
// quem fica de fora é o começo mais antigo da janela — nunca o mês na tela.
const LIMITE = 5000;

/**
 * ACUMULADO DIÁRIO de um mês extra — a mesma convenção da grade de
 * `montarGradeDoMes`: índice i = dia i+1, `dias` posições no total. Série curta
 * (mês de menos dias na comparação, dias sem linha) vira 0 no resto; sem série,
 * tudo em 0. Usado pela home e pelos Indicadores para desenhar "Mês passado" e
 * "Ano passado" — um laço só, para as três telas não divergirem do que a
 * comparação vale.
 */
export function acumuladoDiario(
  serie: { dia: string; cents: number }[] | undefined,
  dias: number,
): number[] {
  const acumulado: number[] = [];
  let soma = 0;
  for (let i = 0; i < dias; i++) {
    soma += serie?.[i]?.cents ?? 0;
    acumulado.push(soma);
  }
  return acumulado;
}

export async function agregadosDoMes(args: {
  supabase: SupabaseClient;
  orgId: string;
  mes: string;
  fuso: string;
  hoje: string;
  filtroVendedor?: string;
  inicioJanela: string;
  /** Meses extras (AAAA-MM) para comparação — mesma janela, sem query nova. */
  mesesExtras?: string[];
}): Promise<{ agregados: AgregadosIndicadores; totalContatos: number; cortado: boolean }> {
  const { supabase, orgId, mes, fuso, hoje, inicioJanela } = args;
  const filtroVendedor = args.filtroVendedor ?? "";

  type Linha = {
    id: string; total_cents: number; status: string; origem: string;
    vendedor_user_id: string | null; contact_id: string | null; created_at: string;
  };
  // As TRÊS leituras não dependem uma da outra (a janela dá as linhas, as
  // outras duas são agregados independentes), então saem juntas: eram 2
  // estágios — a janela inteira + uma rodada de metas/contatos (182–225ms por
  // ida ao Supabase cloud, medido 2026-09-30). Isto beneficia a home, o painel
  // de Indicadores e o endpoint de perguntas da IA, que leem daqui.
  const [
    { linhas: linhasCruas, cortado },
    { data: metas },
    { count: totalContatos },
  ] = await Promise.all([
    carregarJanelaDeVendas(supabase, orgId, inicioJanela, LIMITE),
    supabase
      .from("commercial_goals")
      .select("vendedor_user_id, valor_cents, ano_mes")
      .eq("organization_id", orgId)
      .eq("ano_mes", mes),
    supabase.from("contacts").select("id", { count: "exact", head: true }).eq("organization_id", orgId),
  ]);
  const linhas = linhasCruas as unknown as Linha[];
  const listaMetas = (metas ?? []) as { vendedor_user_id: string | null; valor_cents: number }[];
  const metasVendedores: Record<string, number> = {};
  for (const m of listaMetas) {
    if (m.vendedor_user_id) metasVendedores[m.vendedor_user_id] = m.valor_cents;
  }
  const metaLoja =
    listaMetas.find((m) => m.vendedor_user_id === (filtroVendedor || null))?.valor_cents ??
    listaMetas.find((m) => m.vendedor_user_id === null)?.valor_cents ??
    null;

  const doVendedor = filtroVendedor
    ? linhas.filter((p) => (p.vendedor_user_id ?? "sem_vendedor") === filtroVendedor)
    : linhas;
  const serie = serieDiariaDoMes(doVendedor, mes, fuso);
  const totais = totaisDoMes(doVendedor, mes, fuso);
  const seriesExtras: Record<string, { dia: string; cents: number }[]> = {};
  for (const extra of args.mesesExtras ?? []) {
    seriesExtras[extra] = serieDiariaDoMes(doVendedor, extra, fuso).map((s) => ({ dia: s.dia, cents: s.total_cents }));
  }
  const ranking = vendasPorVendedor(doVendedor, mes, fuso).map((l) => ({
    vendedorId: l.vendedorId,
    total: l.total_cents,
    qtd: l.qtd,
    ticket: l.ticket_medio_cents,
    clientes: l.clientes,
  }));

  let faturado = 0;
  let naoFaturado = 0;
  for (const p of doVendedor) {
    if (!contaComoVenda(p.status) || diaNoFuso(p.created_at, fuso).slice(0, 7) !== mes) continue;
    if (p.status === "faturado") faturado += p.total_cents;
    else naoFaturado += p.total_cents;
  }

  const paraCarteira = linhas.map((p) => ({
    contact_id: p.contact_id,
    total_cents: p.total_cents,
    status: p.status,
    dia: diaNoFuso(p.created_at, fuso),
  }));
  const ciclo = cicloMedioDias(paraCarteira);
  const carteira = situacaoDaCarteira({ pedidos: paraCarteira, totalContatos: totalContatos ?? 0, hoje, cicloDias: ciclo });
  // A janela de 14 meses cobre a situação anterior da maioria. Quem comprou no
  // mês sem NENHUMA compra na janela pode ser novo de verdade ou um cliente
  // antigo que voltou: busca o último pedido antes do mês só para esses ids.
  let positivacao = positivacaoDoMes({ pedidos: paraCarteira, anoMes: mes, cicloDias: ciclo });
  if (positivacao.semHistorico.length > 0) {
    const anterior = await carregarUltimasComprasAntes(
      supabase,
      orgId,
      positivacao.semHistorico,
      `${mes}-01`,
    );
    if (anterior.size > 0) {
      positivacao = positivacaoDoMes({
        pedidos: paraCarteira,
        anoMes: mes,
        cicloDias: ciclo,
        ultimaCompraAntesDoMes: anterior,
      });
    }
  }

  const porCliente = new Map<string, number>();
  for (const p of linhas) {
    if (!p.contact_id || p.status !== "faturado") continue;
    porCliente.set(p.contact_id, (porCliente.get(p.contact_id) ?? 0) + p.total_cents);
  }
  const abc = curvaABC([...porCliente.entries()].map(([chave, cents]) => ({ chave, cents })));

  return {
    agregados: {
      mes,
      vendidoMes: totais.total_cents,
      qtdMes: totais.qtd,
      serieDiaria: serie.map((s) => ({ dia: s.dia, cents: s.total_cents, qtd: s.qtd })),
      metaLoja,
      metasVendedores,
      ranking,
      carteira: {
        ativos: carteira.ativos,
        inativosRecentes: carteira.inativosRecentes,
        inativosAntigos: carteira.inativosAntigos,
        prospects: carteira.prospects,
        cicloDias: carteira.cicloDias,
      },
      positivacao,
      abc: abc.faixas.map((f) => ({ faixa: f.faixa, clientes: f.clientes, cents: f.cents })),
      faturado,
      naoFaturado,
      seriesExtras,
    },
    totalContatos: totalContatos ?? 0,
    cortado,
  };
}
