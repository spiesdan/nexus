/**
 * PEDIDOS POR CIDADE — o resumo do mês por cidade do contato.
 *
 * ## As três definições (aprovadas; ver `docs/business-rules/...` I-01..I-03)
 *
 * - **Pedidos**: `commercial_orders` do mês, exceto `rascunho` e `cancelado`.
 * - **Faturado**: pedidos com `status = 'faturado'` (a mesma régua de
 *   `contexto-indicadores.ts`), somando `total_cents`.
 * - **Recebido**: soma de `financial_payments.valor_cents` dos títulos
 *   (`financial_receivables`) vinculados por `order_id` aos pedidos do mês.
 *   É por PAGAMENTO, não por status do título: `pago` somaria o valor original
 *   e `parcial` esconderia a baixa incompleta. Sem rateio. A âncora é o mês de
 *   criação do PEDIDO; a data do pagamento não importa. Uma cidade sem nenhum
 *   título vinculado devolve `null` ("—"); com título e nada pago, R$ 0,00.
 *   Recebido pode ser maior que faturado (pagamento antes da nota): mostra, não
 *   corrige. Títulos sem `order_id` não têm cidade; ficam fora e vão para o
 *   rodapé (`titulosSemPedidoQtd/Cents`).
 *
 * ## Chave e balde
 *
 * A chave é `cidade normalizada + UF`: caixa, acento e espaço não separam a
 * mesma cidade na mesma UF; mesmo nome em UF diferente são linhas diferentes.
 * Cidade SEM UF nunca funde com homônimo de UF conhecida. Pedido sem contato,
 * contato sem cidade ou cidade vazia caem no balde obrigatório "Sem cidade".
 * Cidade sem pedido no mês não entra na lista.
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

export type CidadeResumo = {
  /** cidade normalizada + UF; `__sem_cidade__` para o balde. */
  chave: string;
  cidade: string;
  uf: string | null;
  pedidos: number;
  totalPedidosCents: number;
  faturadoCents: number;
  /** null = a cidade não tem nenhum título vinculado. */
  recebidoCents: number | null;
  /**
   * O mesmo nome normalizado aparece com mais de uma UF no período (inclui
   * "sem UF"). A tela avisa e oferece correção; o código NUNCA escolhe a UF
   * "certa" nem soma as linhas.
   */
  ufDivergente: boolean;
  /** Sobre totalPedidosCents; null quando o total do período é zero. */
  participacaoPct: number | null;
  ticketMedioCents: number;
  clientes: number;
};

export type TotaisPorCidade = {
  pedidos: number;
  totalPedidosCents: number;
  faturadoCents: number;
  recebidoCents: number;
  clientes: number;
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

export async function vendasPorCidade(args: {
  supabase: SupabaseClient;
  orgId: string;
  mes: string;
  filtroVendedor?: string;
}): Promise<ResultadoPorCidade> {
  const { supabase, orgId, mes } = args;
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
    return {
      cidades: [],
      totais: { pedidos: 0, totalPedidosCents: 0, faturadoCents: 0, recebidoCents: 0, clientes: 0 },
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
  };
  const mapa = new Map<string, Acumulado>();
  const clientesGlobais = new Set<string>();

  for (const p of pedidos) {
    const cidadeCrua = (p.contacts?.cidade ?? "").trim();
    const ufCrua = (p.contacts?.uf ?? "").trim().toUpperCase();
    const uf = ufCrua || null;
    const chave = cidadeCrua ? chaveDaCidade(cidadeCrua, uf) : CHAVE_SEM_CIDADE;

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

    const titulos = p.financial_receivables ?? [];
    if (titulos.length > 0) atual.temTitulo = true;
    for (const t of titulos) {
      for (const pagamento of t.financial_payments ?? []) {
        atual.recebidoCents += centavos(pagamento.valor_cents);
      }
    }
  }

  // Divergência de UF por NOME normalizado: Irati/SC × Irati/PR, ou uma
  // linha sem UF ao lado de uma UF conhecida. Marca todas as linhas do nome.
  const ufsPorNome = new Map<string, Set<string>>();
  for (const a of mapa.values()) {
    if (a.chave === CHAVE_SEM_CIDADE) continue;
    const nome = a.chave.split("|")[0] ?? "";
    const ufs = ufsPorNome.get(nome) ?? new Set<string>();
    ufs.add(a.uf ?? "");
    ufsPorNome.set(nome, ufs);
  }

  const cidades: CidadeResumo[] = [...mapa.values()]
    .map((a) => ({
      chave: a.chave,
      // Grafia mais frequente do período; empate resolve por ordem lexical.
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
      ufDivergente:
        a.chave !== CHAVE_SEM_CIDADE &&
        (ufsPorNome.get(a.chave.split("|")[0] ?? "")?.size ?? 0) > 1,
      participacaoPct: null,
      ticketMedioCents: a.pedidos > 0 ? Math.round(a.totalPedidosCents / a.pedidos) : 0,
      clientes: a.clientes.size,
    }))
    .sort(
      (a, b) =>
        b.totalPedidosCents - a.totalPedidosCents ||
        b.pedidos - a.pedidos ||
        a.cidade.localeCompare(b.cidade),
    );

  const totalPedidosCents = cidades.reduce((s, c) => s + c.totalPedidosCents, 0);
  const faturadoCents = cidades.reduce((s, c) => s + c.faturadoCents, 0);
  const recebidoCents = cidades.reduce((s, c) => s + (c.recebidoCents ?? 0), 0);
  const pedidosTotal = cidades.reduce((s, c) => s + c.pedidos, 0);

  // Maior resto em décimos de ponto percentual: a soma das cidades fecha 100,0%.
  if (totalPedidosCents > 0) {
    const decimos = cidades.map((c) => {
      const exato = (c.totalPedidosCents * 1000) / totalPedidosCents;
      const piso = Math.floor(exato);
      return { cidade: c, piso, resto: exato - piso };
    });
    let sobra = 1000 - decimos.reduce((s, d) => s + d.piso, 0);
    const ordem = [...decimos].sort(
      (a, b) => b.resto - a.resto || b.cidade.totalPedidosCents - a.cidade.totalPedidosCents,
    );
    for (const d of ordem) {
      if (sobra <= 0) break;
      d.piso += 1;
      sobra -= 1;
    }
    for (const d of decimos) d.cidade.participacaoPct = d.piso / 10;
  }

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
    },
    titulosSemPedidoQtd: titulos.length,
    titulosSemPedidoCents: titulos.reduce((s, t) => s + centavos(t.valor_original_cents), 0),
    cortado,
  };
}
