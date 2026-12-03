import { contaComoVenda } from "./dashboard";

/**
 * A CARTEIRA DE CLIENTES — matemática pura do painel estilo Indicadores.
 *
 * Vocabulário do Mercos (ajuda oficial "Situação da carteira de clientes"):
 * - ATIVO: comprou há menos de dois ciclos médios;
 * - INATIVO RECENTE: está há pelo menos dois ciclos, mas menos de três;
 * - INATIVO ANTIGO: três ciclos ou mais sem comprar;
 * - PROSPECT: contato sem nenhuma venda (ou inativo há mais de três anos).
 *
 * O corte NÃO é 30/60/90 dias: a própria ajuda diz que a classificação usa o
 * ciclo médio de compras configurado para a conta.
 *
 * Tudo em dias UTC ("YYYY-MM-DD") — o fuso já foi resolvido por quem chama
 * (`diaNoFuso`), como no resto de `lib/comercial`.
 */

export interface VendaParaCarteira {
  contact_id: string | null;
  total_cents: number;
  status: string;
  dia: string;
}

function soVendas(pedidos: VendaParaCarteira[]): VendaParaCarteira[] {
  return pedidos.filter((p) => p.contact_id && contaComoVenda(p.status));
}

/**
 * Ciclo médio em dias: média dos intervalos entre compras consecutivas de
 * cada cliente, agregada pela mediana (um atacadista não pode puxar a régua
 * da loja inteira). Sem histórico suficiente, 90 dias.
 */
export function cicloMedioDias(pedidos: VendaParaCarteira[]): number {
  const porContato = new Map<string, string[]>();
  for (const p of soVendas(pedidos)) {
    const lista = porContato.get(p.contact_id as string) ?? [];
    lista.push(p.dia);
    porContato.set(p.contact_id as string, lista);
  }
  const medias: number[] = [];
  for (const dias of porContato.values()) {
    const ord = [...new Set(dias)].sort();
    if (ord.length < 2) continue;
    let soma = 0;
    for (let i = 1; i < ord.length; i++) {
      const atual = ord[i] as string;
      const anterior = ord[i - 1] as string;
      soma +=
        (new Date(`${atual}T12:00:00Z`).getTime() - new Date(`${anterior}T12:00:00Z`).getTime()) / 86400000;
    }
    medias.push(soma / (ord.length - 1));
  }
  if (medias.length === 0) return 90;
  medias.sort((a, b) => a - b);
  const meio = Math.floor(medias.length / 2);
  const mediana = medias.length % 2 === 0 ? ((medias[meio - 1] as number) + (medias[meio] as number)) / 2 : (medias[meio] as number);
  return Math.min(365, Math.max(7, Math.round(mediana)));
}

export interface SituacaoDaCarteira {
  ativos: number;
  inativosRecentes: number;
  inativosAntigos: number;
  prospects: number;
  cicloDias: number;
}

function diasEntre(a: string, b: string): number {
  return Math.round(
    (new Date(`${b}T12:00:00Z`).getTime() - new Date(`${a}T12:00:00Z`).getTime()) / 86400000,
  );
}

export function situacaoDaCarteira(args: {
  pedidos: VendaParaCarteira[];
  totalContatos: number;
  hoje: string;
  cicloDias?: number;
}): SituacaoDaCarteira {
  const ciclo = args.cicloDias ?? cicloMedioDias(args.pedidos);
  const ultima = new Map<string, string>();
  for (const p of soVendas(args.pedidos)) {
    const id = p.contact_id as string;
    if (!ultima.has(id) || (ultima.get(id) as string) < p.dia) ultima.set(id, p.dia);
  }
  let ativos = 0;
  let recentes = 0;
  let antigos = 0;
  for (const dia of ultima.values()) {
    const ha = diasEntre(dia, args.hoje);
    // Mercos: "recente" começa em dois ciclos e "antigo" em três.
    if (ha < ciclo * 2) ativos++;
    else if (ha < ciclo * 3) recentes++;
    else antigos++;
  }
  return {
    ativos,
    inativosRecentes: recentes,
    inativosAntigos: antigos,
    prospects: Math.max(0, args.totalContatos - ultima.size),
    cicloDias: ciclo,
  };
}

export interface PositivacaoDoMes {
  /** Clientes distintos que compraram no mês (as quatro fatias somam isto). */
  compraram: number;
  novos: number;
  ativos: number;
  inativosRecentes: number;
  inativosAntigos: number;
  /** Clientes ativos no último dia do mês anterior — denominador do Mercos. */
  base: number;
  pct: number;
  /**
   * Compradores do mês sem histórico de compra DENTRO da janela lida. Quem
   * chama busca o último pedido anterior no banco para não chamar de "novo"
   * um cliente que só ficou fora dos 14 meses da janela.
   */
  semHistorico: string[];
}

/** Dia anterior a "YYYY-MM-DD", em UTC (mesma convenção do resto do módulo). */
function diaAnterior(dia: string): string {
  const d = new Date(`${dia}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/**
 * POSITIVAÇÃO NO MOLDE DO MERCOS (medido no widget e na API em 2026-12-03).
 *
 * Para cada cliente que comprou no mês, olha a compra ANTERIOR e classifica a
 * situação em que ele estava antes de ser positivado:
 * - novo: nunca comprou antes;
 * - ativo: última compra há menos de dois ciclos médios;
 * - inativo recente: entre dois e três ciclos;
 * - inativo antigo: três ciclos ou mais.
 *
 * O percentual é `clientes_ativos / ativos no fim do mês anterior`. O numerador
 * é SÓ o segmento ativo, não todos os positivados: a API do Mercos devolveu
 * 27 ativos com 2,6341463415% (27 ÷ 0,026341463415 = 1.025, os ativos do fim
 * de novembro) e 270 com 25,6898192198% (270 ÷ 0,256898192198 = 1.051).
 */
export function positivacaoDoMes(args: {
  pedidos: VendaParaCarteira[];
  anoMes: string;
  cicloDias?: number;
  /** Última compra antes do mês para quem não tem histórico na janela. */
  ultimaCompraAntesDoMes?: Map<string, string>;
}): PositivacaoDoMes {
  const ciclo = args.cicloDias ?? cicloMedioDias(args.pedidos);
  const inicio = `${args.anoMes}-01`;
  const fimAnterior = diaAnterior(inicio);

  const ultimaAntes = new Map<string, string>();
  const primeiraNoMes = new Map<string, string>();
  for (const p of soVendas(args.pedidos)) {
    const id = p.contact_id as string;
    if (p.dia < inicio) {
      const atual = ultimaAntes.get(id);
      if (!atual || atual < p.dia) ultimaAntes.set(id, p.dia);
    } else if (p.dia.startsWith(args.anoMes)) {
      const atual = primeiraNoMes.get(id);
      if (!atual || atual > p.dia) primeiraNoMes.set(id, p.dia);
    }
  }
  for (const [id, dia] of args.ultimaCompraAntesDoMes ?? []) {
    if (dia >= inicio) continue;
    const atual = ultimaAntes.get(id);
    if (!atual || atual < dia) ultimaAntes.set(id, dia);
  }

  let base = 0;
  for (const dia of ultimaAntes.values()) {
    if (diasEntre(dia, fimAnterior) < ciclo * 2) base++;
  }

  let novos = 0;
  let ativos = 0;
  let recentes = 0;
  let antigos = 0;
  const semHistorico: string[] = [];
  for (const [id, primeira] of primeiraNoMes) {
    const anterior = ultimaAntes.get(id);
    if (!anterior) {
      novos++;
      semHistorico.push(id);
      continue;
    }
    const gap = diasEntre(anterior, primeira);
    if (gap < ciclo * 2) ativos++;
    else if (gap < ciclo * 3) recentes++;
    else antigos++;
  }

  const compraram = primeiraNoMes.size;
  return {
    compraram,
    novos,
    ativos,
    inativosRecentes: recentes,
    inativosAntigos: antigos,
    base,
    // Numerador é o segmento ativo — o novo e o antigo que voltou aparecem no
    // gráfico, mas não entram no percentual de positivação do Mercos.
    pct: base > 0 ? (ativos / base) * 100 : 0,
    semHistorico,
  };
}

/** Quantos clientes distintos compraram no mês. */
export function clientesNoMes(pedidos: VendaParaCarteira[], anoMes: string): number {
  const ids = new Set<string>();
  for (const p of soVendas(pedidos)) {
    if (p.dia.startsWith(anoMes)) ids.add(p.contact_id as string);
  }
  return ids.size;
}

export interface FaixaABC {
  faixa: "A" | "B" | "C";
  clientes: number;
  cents: number;
  pct: number;
}

/**
 * Curva ABC por faturamento acumulado: A até 80%, B até 95%, C o resto —
 * o corte do relatório do Mercos. Entrada já somada por cliente, em cents.
 */
export function curvaABC(valores: { chave: string; cents: number }[]): { faixas: FaixaABC[]; total: number } {
  const total = valores.reduce((a, v) => a + v.cents, 0);
  const faixas: FaixaABC[] = [
    { faixa: "A", clientes: 0, cents: 0, pct: 0 },
    { faixa: "B", clientes: 0, cents: 0, pct: 0 },
    { faixa: "C", clientes: 0, cents: 0, pct: 0 },
  ];
  if (total <= 0) return { faixas, total };
  let acumulado = 0;
  for (const v of [...valores].sort((a, b) => b.cents - a.cents)) {
    acumulado += v.cents;
    const f = faixas[acumulado / total <= 0.8 ? 0 : acumulado / total <= 0.95 ? 1 : 2] as FaixaABC;
    f.clientes++;
    f.cents += v.cents;
  }
  for (const f of faixas) f.pct = (f.cents / total) * 100;
  return { faixas, total };
}
