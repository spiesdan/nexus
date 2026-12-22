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
 * A chave é o **código IBGE** do município quando cidade + UF resolvem na
 * tabela oficial (`lib/fiscal/municipio-ibge.ts`): caixa, acento, espaço e
 * grafia errada de UF não separam a mesma cidade. Nome colado que só existe
 * com espaço NA MESMA UF ("majorvieira" em SC → MAJOR VIEIRA/SC), quando o
 * casamento é único, também resolve e funde na mesma linha; as grafias cruas
 * ficam em `revisao.variantes`. Quando a UF do cadastro não
 * existe para aquele nome mas o nome existe em UMA UF só (Imbituva não existe
 * em SC), a chave usa a UF resolvida e a linha conta os contatos com UF
 * diferente para a revisão. Homônimos reais (Irati/PR × Irati/SC, Palmeira/PR ×
 * Palmeira/SC) resolvem em códigos diferentes e continuam duas linhas — o
 * código nunca escolhe a UF por conta própria. Nome que não resolve em nenhuma
 * UF (RIO NEGRO em SC: existe em PR e MS) vira chave `nome|UF crua` com
 * `revisar=true`.
 * Pedido sem contato, contato sem cidade ou cidade vazia caem no balde
 * obrigatório "Sem cidade". Cidade sem pedido no mês não entra na lista; no
 * dia, a cidade pode aparecer com zeros (a tela filtra pelo período).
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

import { municipioIbge, normalizarMunicipio } from "@/lib/fiscal/municipio-ibge";

/**
 * O que corrigir/rastrear na linha. Nasce quando há contatos do período com UF
 * diferente da resolvida pelo IBGE (`ufsDivergentes`/`contatos`) OU quando a
 * linha fundiu uma grafia colada resolvida pelo fallback de espaço da mesma UF
 * (aí `ufsDivergentes=[]` e `contatos=0`; o que importa são as `variantes`).
 * `ufsDivergentes` leva `""` quando o contato não tem UF; `contatos` é o número
 * de contatos distintos com UF divergente.
 */
export type RevisaoDeUf = {
  /** Cidade como o cadastro escreve (a variante mais comum do período). */
  cidade: string;
  /** UF resolvida (IBGE) quando existe; a crua quando o nome não resolve. */
  uf: string | null;
  /**
   * TODAS as grafias cruas do período para este código IBGE. O link de revisão
   * manda todas: filtrar só pela variante mais comum deixaria de fora quem foi
   * cadastrado como "majorvieira" ou "Prudentopolis" sem acento.
   */
  variantes: string[];
  ufsDivergentes: string[];
  contatos: number;
};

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
  /** Contatos do período com UF diferente da resolvida. */
  ufDivergente: boolean;
};

export type CidadeResumo = {
  /**
   * `ibge:<código>` quando o município resolve; `nome|UF` quando não resolve;
   * `__sem_cidade__` para o balde.
   */
  chave: string;
  /** cMun de 7 dígitos quando resolveu; null quando a chave é por nome. */
  codigoIbge: string | null;
  cidade: string;
  /** UF resolvida pelo IBGE; sem resolução, a UF crua do cadastro. */
  uf: string | null;
  /** O MÊS selecionado (colunas de topo). */
  pedidos: number;
  totalPedidosCents: number;
  faturadoCents: number;
  recebidoCents: number | null;
  /** Contatos do mês com UF diferente da resolvida. */
  ufDivergente: boolean;
  /**
   * Filtro/grafias para revisão; null quando não há contato com UF divergente
   * nem grafia colada resolvida pelo fallback de espaço da mesma UF.
   */
  revisao: RevisaoDeUf | null;
  /** true = o nome não resolve em nenhuma UF do IBGE; a linha pede revisão. */
  revisar: boolean;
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
  financial_receivables:
    | {
        valor_original_cents: number | null;
        financial_payments: { valor_cents: number | null }[] | null;
      }[]
    | null;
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
    const zero = {
      pedidos: 0,
      totalPedidosCents: 0,
      faturadoCents: 0,
      recebidoCents: 0,
      clientes: 0,
    };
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
    codigoIbge: string | null;
    revisar: boolean;
    variantes: Map<string, number>;
    uf: string | null;
    /** Contatos distintos cuja UF crua difere da resolvida. */
    contatosDivergentes: Set<string>;
    ufsDivergentes: Set<string>;
    /** true = alguma grafia da linha só resolveu pelo fallback de espaço. */
    teveFallbackDeEspaco: boolean;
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
    diaContatosDivergentes: Set<string>;
    diaUfsDivergentes: Set<string>;
  };
  const mapa = new Map<string, Acumulado>();
  const clientesGlobais = new Set<string>();
  const clientesGlobaisDia = new Set<string>();

  for (const p of pedidos) {
    const cidadeCrua = (p.contacts?.cidade ?? "").trim();
    const ufCrua = (p.contacts?.uf ?? "").trim().toUpperCase();
    const uf = ufCrua || null;
    // O IBGE é a fonte da chave: cidade+UF que resolvem viram o código do
    // município; quando a UF do cadastro não existe para o nome mas o nome só
    // existe em UMA UF (Imbituva/SC), a segunda chamada adota essa UF — é
    // fallback do INDICADOR, não da emissão fiscal, que nunca chuta município.
    const municipio = cidadeCrua
      ? (municipioIbge(cidadeCrua, uf) ?? municipioIbge(cidadeCrua, null))
      : null;
    const chave = !cidadeCrua
      ? CHAVE_SEM_CIDADE
      : municipio
        ? `ibge:${municipio.codigo}`
        : chaveDaCidade(cidadeCrua, uf);
    const ehHoje = diaNoFuso(p.created_at, fuso) === hoje;

    let atual = mapa.get(chave);
    if (!atual) {
      atual = {
        chave,
        codigoIbge: municipio?.codigo ?? null,
        revisar: Boolean(cidadeCrua) && !municipio,
        variantes: new Map(),
        uf: municipio?.uf ?? uf,
        contatosDivergentes: new Set(),
        ufsDivergentes: new Set(),
        teveFallbackDeEspaco: false,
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
        diaContatosDivergentes: new Set(),
        diaUfsDivergentes: new Set(),
      };
      mapa.set(chave, atual);
    }
    // Divergência = contato com UF diferente da resolvida ("" conta: cadastro
    // sem UF). Homônimo real tem cada UF no seu código, então não diverge.
    const diverge = municipio !== null && (uf ?? "") !== municipio.uf;
    if (diverge && p.contact_id) {
      atual.contatosDivergentes.add(p.contact_id);
      atual.ufsDivergentes.add(uf ?? "");
    }
    // Fallback de espaço: a grafia normalizada difere do nome oficial só pelo
    // espaço ("majorvieira" × "Major Vieira"). Mantém as duas em revisao.variantes.
    if (
      municipio &&
      normalizarMunicipio(cidadeCrua.split(",")[0] ?? "") !==
        normalizarMunicipio(municipio.nome)
    ) {
      atual.teveFallbackDeEspaco = true;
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
        if (diverge) {
          atual.diaContatosDivergentes.add(p.contact_id);
          atual.diaUfsDivergentes.add(uf ?? "");
        }
      }
    }
  }

  const cidades: CidadeResumo[] = [...mapa.values()]
    .map((a) => {
      const rotulo =
        a.chave === CHAVE_SEM_CIDADE
          ? "Sem cidade"
          : ([...a.variantes.entries()].sort(
              (x, y) => y[1] - x[1] || x[0].localeCompare(y[0]),
            )[0]?.[0] ?? "Sem cidade");
      const revisao: RevisaoDeUf | null =
        a.contatosDivergentes.size > 0 || a.teveFallbackDeEspaco
          ? {
              cidade: rotulo,
              uf: a.uf,
              variantes: [...a.variantes.keys()].sort((x, y) => x.localeCompare(y, "pt-BR")),
              ufsDivergentes: [...a.ufsDivergentes].sort(),
              contatos: a.contatosDivergentes.size,
            }
          : null;
      return {
        chave: a.chave,
        codigoIbge: a.codigoIbge,
        cidade: rotulo,
        uf: a.uf,
        pedidos: a.pedidos,
        totalPedidosCents: a.totalPedidosCents,
        faturadoCents: a.faturadoCents,
        recebidoCents: a.temTitulo ? a.recebidoCents : null,
        ufDivergente: a.contatosDivergentes.size > 0,
        revisao,
        revisar: a.revisar,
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
          ufDivergente: a.diaContatosDivergentes.size > 0,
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
