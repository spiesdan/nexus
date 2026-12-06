/**
 * PEDIDOS POR CIDADE — o resumo do mês (e do dia) por cidade do contato.
 *
 * ## As três definições (aprovadas; ver `docs/business-rules/...` I-01..I-03)
 *
 * - **Pedidos**: `commercial_orders` do mês, exceto `rascunho` e `cancelado`.
 * - **Faturado**: pedidos com `status = 'faturado'` (a mesma régua de
 *   `contexto-indicadores.ts`), somando `total_cents`.
 * - **Recebido**: soma de `financial_payments.valor_cents` dos títulos
 *   (`financial_receivables`) vinculados por `order_id` aos pedidos do mês.
 *   É por PAGAMENTO, não por status do título: `pago` somaria o valor original
 *   e `parcial` esconderia a baixa incompleta. Sem rateio. A âncora é o mês (ou
 *   o dia) de criação do PEDIDO; a data do pagamento não importa. Uma cidade
 *   sem nenhum título vinculado devolve `null` ("—"); com título e nada pago,
 *   R$ 0,00. Recebido pode ser maior que faturado (pagamento antes da nota):
 *   mostra, não corrige. Títulos sem `order_id` não têm cidade; ficam fora e
 *   vão para o rodapé (`titulosSemPedidoQtd/Cents`).
 *
 * ## Períodos
 *
 * A resposta traz o MÊS nas colunas de topo e o DIA no bloco `dia` de cada
 * cidade. O dia é o `hoje` no fuso da organização, derivado do MESMO conjunto
 * já buscado (sem segunda consulta). Pedidos, faturado, recebido, participação,
 * ticket e clientes do bloco diário são calculados só com os pedidos criados
 * naquele dia; recebido diário soma pagamentos de títulos de pedidos criados no
 * dia, em qualquer data de pagamento. Assim o toggle Hoje/Mês usa o mesmo
 * conjunto e as três colunas ficam coerentes.
 *
 * ## Chave e balde
 *
 * A chave é `cidade normalizada + UF`: caixa, acento e espaço não separam a
 * mesma cidade na mesma UF; mesmo nome em UF diferente são linhas diferentes.
 * Cidade SEM UF nunca funde com homônimo de UF conhecida. Pedido sem contato,
 * contato sem cidade ou cidade vazia caem no balde obrigatório "Sem cidade".
 * Cidade sem pedido no mês não entra na lista; no dia, a cidade pode aparecer
 * com zeros (a tela filtra pelo período).
 *
 * ## Participação e volume
 *
 * `participacaoPct` é sobre o VALOR DOS PEDIDOS (`totalPedidosCents`), não sobre
 * faturado; arredondamento por maior resto para a soma fechar 100,0%. Total do
 * período zero → `null` (a tela mostra "—"), nunca 0. O filtro de vendedor entra
 * na QUERY; o teto de 20.000 conta o conjunto já filtrado e `cortado` só é true
 * quando há a 20.001ª linha.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export type PeriodoResumo = {
  pedidos: number;
  totalPedidosCents: number;
  faturadoCents: number;
  /** null = o período não tem nenhum título vinculado. */
  recebidoCents: number | null;
  /** Sobre totalPedidosCents do período; null quando o total é zero. */
  participacaoPct: number | null;
  ticketMedioCents: number;
  clientes: number;
  /** Divergência de UF no PERÍODO (mesmo nome normalizado, UFs diferentes). */
  ufDivergente: boolean;
};

export type CidadeResumo = {
  /** cidade normalizada + UF; `__sem_cidade__` para o balde. */
  chave: string;
  cidade: string;
  uf: string | null;
  /** O MÊS selecionado (colunas de topo). */
  pedidos: number;
  totalPedidosCents: number;
  faturadoCents: number;
  recebidoCents: number | null;
  ufDivergente: boolean;
  participacaoPct: number | null;
  ticketMedioCents: number;
  clientes: number;
  /** O DIA (`hoje` no fuso da organização). */
  dia: PeriodoResumo;
};

export type TotaisPeriodo = {
  pedidos: number;
  totalPedidosCents: number;
  faturadoCents: number;
  recebidoCents: number;
  clientes: number;
};

export type TotaisPorCidade = TotaisPeriodo & {
  dia: TotaisPeriodo;
};

export type ResultadoPorCidade = {
  cidades: CidadeResumo[];
  totais: TotaisPorCidade;
  /** Títulos do mês SEM `order_id` (não têm cidade) — rodapé. */
  titulosSemPedidoQtd: number;
  titulosSemPedidoCents: number;
  /** true quando havia a 20.001ª linha do conjunto já filtrado. */
  cortado: boolean;
};

export const TETO_PEDIDOS_POR_CIDADE = 20_000;

/** " Sem cidade " não existe no banco: é o balde de quem não tem cidade. */
const CHAVE_SEM_CIDADE = "__sem_cidade__";

function proximoMes(mes: string): string {
  const [ano = 1970, m = 1] = mes.split("-").map(Number);
  const d = new Date(Date.UTC(ano, m, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function diaNoFuso(iso: string, fuso: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: fuso,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
}

export function normalizarCidade(cidade: string): string {
  return cidade
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function chaveDaCidade(cidade: string, uf: string | null): string {
  return `${normalizarCidade(cidade)}|${uf ?? ""}`;
}

type PedidoDoMes = {
  id: string;
  contact_id: string | null;
  total_cents: number;
  status: string;
  created_at: string;
  vendedor_user_id: string | null;
  contacts: { cidade: string | null; uf: string | null } | null;
  financial_receivables: {
    valor_original_cents: number | null;
    financial_payments: { valor_cents: number | null }[] | null;
  }[] | null;
};

function centavos(valor: number | null | undefined): number {
  return typeof valor === "number" && Number.isFinite(valor) ? valor : 0;
}

/** Maior resto em décimos de ponto percentual: a soma fecha 100,0%. */
function distribuirParticipacao(
  linhas: { totalPedidosCents: number; participacaoPct: number | null }[],
): void {
  const total = linhas.reduce((s, l) => s + l.totalPedidosCents, 0);
  for (const l of linhas) l.participacaoPct = null;
  if (total <= 0) return;
  const decimos = linhas.map((l) => {
    const exato = (l.totalPedidosCents * 1000) / total;
    const piso = Math.floor(exato);
    return { linha: l, piso, resto: exato - piso };
  });
  let sobra = 1000 - decimos.reduce((s, d) => s + d.piso, 0);
  const ordem = [...decimos].sort(
    (a, b) => b.resto - a.resto || b.linha.totalPedidosCents - a.linha.totalPedidosCents,
  );
  for (const d of ordem) {
    if (sobra <= 0) break;
    d.piso += 1;
    sobra -= 1;
  }
  for (const d of decimos) d.linha.participacaoPct = d.piso / 10;
}

export async function vendasPorCidade(args: {
  supabase: SupabaseClient;
  orgId: string;
  mes: string;
  hoje: string;
  fuso: string;
  filtroVendedor?: string;
}): Promise<ResultadoPorCidade> {
  const { supabase, orgId, mes, hoje, fuso } = args;
  const filtro = args.filtroVendedor?.trim() ?? "";
  const inicio = `${mes}-01`;
  const fim = `${proximoMes(mes)}-01`;

  let consulta = supabase
    .from("commercial_orders")
    .select(
      "id, contact_id, total_cents, status, created_at, vendedor_user_id, " +
        "contacts(cidade, uf), " +
        "financial_receivables(valor_original_cents, financial_payments(valor_cents))",
    )
    .eq("organization_id", orgId)
    .not("status", "in", "(rascunho,cancelado)")
    .gte("created_at", `${inicio}T00:00:00Z`)
    .lt("created_at", `${fim}T00:00:00Z`);

  // O filtro de vendedor é da QUERY: o teto abaixo já conta o conjunto filtrado.
  if (filtro === "sem_vendedor") consulta = consulta.is("vendedor_user_id", null);
  else if (filtro) consulta = consulta.eq("vendedor_user_id", filtro);

  // Uma linha a mais para distinguir "exatamente 20.000" de "cortou".
  const { data: brutos, error } = await consulta.limit(TETO_PEDIDOS_POR_CIDADE + 1);
  if (error || !brutos) {
    const zero = { pedidos: 0, totalPedidosCents: 0, faturadoCents: 0, recebidoCents: 0, clientes: 0 };
    return {
      cidades: [],
      totais: { ...zero, dia: zero },
      titulosSemPedidoQtd: 0,
      titulosSemPedidoCents: 0,
      cortado: false,
    };
  }

  const todos = brutos as unknown as PedidoDoMes[];
  const cortado = todos.length > TETO_PEDIDOS_POR_CIDADE;
  const pedidos = cortado ? todos.slice(0, TETO_PEDIDOS_POR_CIDADE) : todos;

  type Acumulado = {
    chave: string;
    variantes: Map<string, number>;
    uf: string | null;
    pedidos: number;
    totalPedidosCents: number;
    faturadoCents: number;
    recebidoCents: number;
    temTitulo: boolean;
    clientes: Set<string>;
    diaPedidos: number;
    diaTotalPedidosCents: number;
    diaFaturadoCents: number;
    diaRecebidoCents: number;
    diaTemTitulo: boolean;
    diaClientes: Set<string>;
  };
  const mapa = new Map<string, Acumulado>();
  const clientesGlobais = new Set<string>();
  const ufsPorNome = new Map<string, Set<string>>();
  const diaUfsPorNome = new Map<string, Set<string>>();
  const clientesGlobaisDia = new Set<string>();

  for (const p of pedidos) {
    const cidadeCrua = (p.contacts?.cidade ?? "").trim();
    const ufCrua = (p.contacts?.uf ?? "").trim().toUpperCase();
    const uf = ufCrua || null;
    const chave = cidadeCrua ? chaveDaCidade(cidadeCrua, uf) : CHAVE_SEM_CIDADE;
    const nome = cidadeCrua ? normalizarCidade(cidadeCrua) : null;
    const ehHoje = diaNoFuso(p.created_at, fuso) === hoje;

    let atual = mapa.get(chave);
    if (!atual) {
      atual = {
        chave,
        variantes: new Map(),
        uf,
        pedidos: 0,
        totalPedidosCents: 0,
        faturadoCents: 0,
        recebidoCents: 0,
        temTitulo: false,
        clientes: new Set(),
        diaPedidos: 0,
        diaTotalPedidosCents: 0,
        diaFaturadoCents: 0,
        diaRecebidoCents: 0,
        diaTemTitulo: false,
        diaClientes: new Set(),
      };
      mapa.set(chave, atual);
    }
    atual.pedidos += 1;
    atual.totalPedidosCents += centavos(p.total_cents);
    if (p.status === "faturado") atual.faturadoCents += centavos(p.total_cents);
    if (cidadeCrua) atual.variantes.set(cidadeCrua, (atual.variantes.get(cidadeCrua) ?? 0) + 1);
    if (p.contact_id) {
      atual.clientes.add(p.contact_id);
      clientesGlobais.add(p.contact_id);
    }
    if (nome) {
      const ufs = ufsPorNome.get(nome) ?? new Set<string>();
      ufs.add(uf ?? "");
      ufsPorNome.set(nome, ufs);
    }

    const titulos = p.financial_receivables ?? [];
    if (titulos.length > 0) atual.temTitulo = true;
    let recebidoDoPedido = 0;
    for (const t of titulos) {
      for (const pagamento of t.financial_payments ?? []) {
        recebidoDoPedido += centavos(pagamento.valor_cents);
      }
    }
    atual.recebidoCents += recebidoDoPedido;

    if (ehHoje) {
      atual.diaPedidos += 1;
      atual.diaTotalPedidosCents += centavos(p.total_cents);
      if (p.status === "faturado") atual.diaFaturadoCents += centavos(p.total_cents);
      if (titulos.length > 0) atual.diaTemTitulo = true;
      atual.diaRecebidoCents += recebidoDoPedido;
      if (p.contact_id) {
        atual.diaClientes.add(p.contact_id);
        clientesGlobaisDia.add(p.contact_id);
      }
      if (nome) {
        const ufs = diaUfsPorNome.get(nome) ?? new Set<string>();
        ufs.add(uf ?? "");
        diaUfsPorNome.set(nome, ufs);
      }
    }
  }

  const cidades: CidadeResumo[] = [...mapa.values()]
    .map((a) => {
      const nome = a.chave !== CHAVE_SEM_CIDADE ? (a.chave.split("|")[0] ?? "") : null;
      return {
        chave: a.chave,
        cidade:
          a.chave === CHAVE_SEM_CIDADE
            ? "Sem cidade"
            : [...a.variantes.entries()].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))[0]?.[0] ??
              "Sem cidade",
        uf: a.uf,
        pedidos: a.pedidos,
        totalPedidosCents: a.totalPedidosCents,
        faturadoCents: a.faturadoCents,
        recebidoCents: a.temTitulo ? a.recebidoCents : null,
        ufDivergente: nome != null && (ufsPorNome.get(nome)?.size ?? 0) > 1,
        participacaoPct: null,
        ticketMedioCents: a.pedidos > 0 ? Math.round(a.totalPedidosCents / a.pedidos) : 0,
        clientes: a.clientes.size,
        dia: {
          pedidos: a.diaPedidos,
          totalPedidosCents: a.diaTotalPedidosCents,
          faturadoCents: a.diaFaturadoCents,
          recebidoCents: a.diaTemTitulo ? a.diaRecebidoCents : null,
          participacaoPct: null,
          ticketMedioCents:
            a.diaPedidos > 0 ? Math.round(a.diaTotalPedidosCents / a.diaPedidos) : 0,
          clientes: a.diaClientes.size,
          ufDivergente: nome != null && (diaUfsPorNome.get(nome)?.size ?? 0) > 1,
        },
      };
    })
    .sort(
      (a, b) =>
        b.totalPedidosCents - a.totalPedidosCents ||
        b.pedidos - a.pedidos ||
        a.cidade.localeCompare(b.cidade),
    );

  distribuirParticipacao(cidades);
  distribuirParticipacao(cidades.map((c) => c.dia));

  const totalPedidosCents = cidades.reduce((s, c) => s + c.totalPedidosCents, 0);
  const faturadoCents = cidades.reduce((s, c) => s + c.faturadoCents, 0);
  const recebidoCents = cidades.reduce((s, c) => s + (c.recebidoCents ?? 0), 0);
  const pedidosTotal = cidades.reduce((s, c) => s + c.pedidos, 0);
  const diaPedidos = cidades.reduce((s, c) => s + c.dia.pedidos, 0);
  const diaTotalPedidosCents = cidades.reduce((s, c) => s + c.dia.totalPedidosCents, 0);
  const diaFaturadoCents = cidades.reduce((s, c) => s + c.dia.faturadoCents, 0);
  const diaRecebidoCents = cidades.reduce((s, c) => s + (c.dia.recebidoCents ?? 0), 0);

  // Títulos SEM order_id: não têm cidade; o rodapé informa quantidade e valor.
  const { data: semPedido } = await supabase
    .from("financial_receivables")
    .select("valor_original_cents")
    .eq("organization_id", orgId)
    .is("order_id", null)
    .gte("created_at", `${inicio}T00:00:00Z`)
    .lt("created_at", `${fim}T00:00:00Z`);
  const titulos = (semPedido ?? []) as unknown as { valor_original_cents: number | null }[];

  return {
    cidades,
    totais: {
      pedidos: pedidosTotal,
      totalPedidosCents,
      faturadoCents,
      recebidoCents,
      clientes: clientesGlobais.size,
      dia: {
        pedidos: diaPedidos,
        totalPedidosCents: diaTotalPedidosCents,
        faturadoCents: diaFaturadoCents,
        recebidoCents: diaRecebidoCents,
        clientes: clientesGlobaisDia.size,
      },
    },
    titulosSemPedidoQtd: titulos.length,
    titulosSemPedidoCents: titulos.reduce((s, t) => s + centavos(t.valor_original_cents), 0),
    cortado,
  };
}
