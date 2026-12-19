import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { isServiceRoleConfigured } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { acumuladoDiario, agregadosDoMes } from "@/lib/comercial/contexto-indicadores";
import { vendasPorCidade } from "@/lib/comercial/por-cidade";
import { diasNoMes } from "@/lib/comercial/inteligencia";
import { deslocarMes, fusoValido, mesAtualNoFuso, montarGradeDoMes } from "@/lib/comercial/visao-do-mes";
import { lerFlagsIaFase1 } from "@/lib/ia-fase1/flags";

import { IndicadoresClient, type DadosIndicadores } from "./_indicadores";

const ANO_MES = /^[0-9]{4}-(0[1-9]|1[0-2])$/;

/**
 * INDICADORES — o painel no molde do Mercos (medido em 2026-09-06).
 *
 * É o mesmo componente em `/app` (a porta de entrada) e em
 * `/app/indicadores` (link direto/legado). Quem renderiza cuida do motorista
 * e do usuário sem organização; aqui basta a sessão e a organização ativa.
 *
 * Agregados vêm de `agregadosDoMes` (fonte única com o Indicador IA); aqui
 * ficam só fuso, nomes de vendedores e a montagem da tela. O servidor agrega
 * tudo e o cliente só desenha — nenhuma linha de pedido viaja ao browser.
 */
export async function IndicadoresPainel({
  searchParams,
}: {
  searchParams: Promise<{ mes?: string; vendedor?: string }>;
}) {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  // Sem organização não há painel: o Inbox é a casa anterior e não cria loop
  // quando este componente está montado na própria `/app`.
  if (!activeOrg) redirect("/app/inbox");
  const params = await searchParams;

  const supabase = await createClient();
  const agoraMs = new Date().getTime();

  const { data: org } = await supabase
    .from("organizations")
    .select("timezone, settings")
    .eq("id", activeOrg.orgId)
    .maybeSingle();
  const fuso = fusoValido(
    (org as unknown as { timezone?: string | null } | null)?.timezone ?? null,
  );
  const iaFase1 = lerFlagsIaFase1((org as unknown as { settings?: unknown } | null)?.settings);

  const mesAtual = mesAtualNoFuso(fuso, agoraMs);
  const mes = ANO_MES.test(params.mes ?? "") ? (params.mes as string) : mesAtual;
  const hoje = new Intl.DateTimeFormat("en-CA", {
    timeZone: fuso,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(agoraMs));
  const filtroVendedor = params.vendedor?.trim() ?? "";
  const mesAnterior = deslocarMes(mes, -1);
  const mesAnoPassado = deslocarMes(mes, -12);

  const [cidadeResumo, resultado] = await Promise.all([
    vendasPorCidade({ supabase, orgId: activeOrg.orgId, mes, hoje, fuso, filtroVendedor }),
    agregadosDoMes({
      supabase,
      orgId: activeOrg.orgId,
      mes,
      fuso,
      hoje,
      filtroVendedor,
      inicioJanela: `${deslocarMes(mes, -13)}-01`,
      mesesExtras: [mesAnterior, mesAnoPassado],
    }),
  ]);
  const { agregados: ag, totalContatos, cortado } = resultado;

  const dias = diasNoMes(mes);
  const {
    vendaAc,
    metaAc,
    projecaoAc,
    vendidoHoje,
    diasDecorridos,
    necessarioDia,
    diasUteisRestantes,
    previsaoMes,
    ehMesAtual,
  } = montarGradeDoMes({ agregados: ag, mes, hoje });
  const compAnt = acumuladoDiario(ag.seriesExtras[mesAnterior], dias);
  const compAno = acumuladoDiario(ag.seriesExtras[mesAnoPassado], dias);

  // Nome de vendedor é cortesia (o id curto abaixo cobre), mas cada um custa UMA
  // chamada à Admin API do Auth. Resolver todos os membros da org — até 50 com a
  // query antiga em `user_organizations` — gastava 50 chamadas para, na maioria
  // dos meses, três nomes aparecerem na tela. Alvo = quem EXISTE no ranking do
  // mês, que é o único lugar onde `nomeVendedor` é usado (ranking + filtro de
  // vendedor saem do mesmo `ag.ranking`). Vendedor que saiu da org continua
  // resolvendo — a Admin API não olha membership — e o fantasma `sem_vendedor`
  // (venda sem dono) não é usuário: fica no rótulo fixo.
  const nomes: Record<string, string> = {};
  const ids = [...new Set(ag.ranking.map((r) => r.vendedorId))].filter((id) => id !== "sem_vendedor");
  if (isServiceRoleConfigured() && ids.length > 0) {
    const admin = createAdminClient();
    await Promise.all(
      ids.map(async (id) => {
        try {
          const { data: userRes } = await admin.auth.admin.getUserById(id);
          const nome = userRes?.user?.user_metadata?.full_name as string | undefined;
          if (nome?.trim()) nomes[id] = nome.trim();
        } catch {
          // Nome é cortesia; o id curto abaixo cobre.
        }
      }),
    );
  }
  const nomeVendedor = (id: string): string =>
    id === "sem_vendedor" ? "Sem vendedor" : (nomes[id] ?? id.slice(0, 8));

  const ranking = ag.ranking
    .map((l) => {
      const meta = ag.metasVendedores[l.vendedorId] ?? null;
      return {
        id: l.vendedorId,
        nome: nomeVendedor(l.vendedorId),
        total: l.total,
        qtd: l.qtd,
        ticket: l.ticket,
        clientes: l.clientes,
        meta,
        pctMeta: meta ? (l.total / meta) * 100 : null,
      };
    })
    .sort((a, b) => b.total - a.total);

  const vendedoresFiltro = [
    ...new Map(ranking.map((r) => [r.id, r.nome]) as [string, string][]).entries(),
  ].map(([id, nome]) => ({ id, nome }));

  const [ano = "", mm = ""] = mes.split("-");
  const ROTULOS_MES = [
    "jan",
    "fev",
    "mar",
    "abr",
    "mai",
    "jun",
    "jul",
    "ago",
    "set",
    "out",
    "nov",
    "dez",
  ];
  const dados: DadosIndicadores = {
    mes,
    mesAtual,
    ehMesAtual,
    rotuloMes: `${ROTULOS_MES[Number(mm || "0") - 1] ?? mm}/${ano.slice(2)}`,
    nomeLoja: activeOrg.name,
    diaHoje: diasDecorridos,
    serie: ag.serieDiaria.map((s, i) => ({
      dia: Number(s.dia.slice(8, 10)),
      vendas: s.cents,
      vendaAc: vendaAc[i] ?? 0,
      metaAc: metaAc?.[i] ?? null,
      mesAnt: compAnt[i] ?? null,
      mesAno: compAno[i] ?? null,
      projecao: projecaoAc[i] ?? null,
    })),
    vendidoMes: ag.vendidoMes,
    qtdMes: ag.qtdMes,
    vendidoHoje,
    objetivo: ag.metaLoja,
    pctObjetivo: ag.metaLoja ? (ag.vendidoMes / ag.metaLoja) * 100 : null,
    necessarioDia,
    diasUteisRestantes,
    previsaoMes,
    faturado: ag.faturado,
    naoFaturado: ag.naoFaturado,
    carteira: { ...ag.carteira, total: totalContatos },
    positivacao: {
      compraram: ag.positivacao.compraram,
      base: ag.positivacao.base,
      pct: ag.positivacao.pct,
      novos: ag.positivacao.novos,
      ativos: ag.positivacao.ativos,
      inativosRecentes: ag.positivacao.inativosRecentes,
      inativosAntigos: ag.positivacao.inativosAntigos,
    },
    abc: {
      faixas: (() => {
        const totalAbc = ag.abc.reduce((a, f) => a + f.cents, 0);
        return ag.abc.map((f) => ({ ...f, pct: totalAbc > 0 ? (f.cents / totalAbc) * 100 : 0 }));
      })(),
      total: ag.abc.reduce((a, f) => a + f.cents, 0),
    },
    ranking,
    cidades: cidadeResumo.cidades,
    cidadesCortado: cidadeResumo.cortado,
    cidadesTotais: cidadeResumo.totais,
    titulosSemPedidoQtd: cidadeResumo.titulosSemPedidoQtd,
    titulosSemPedidoCents: cidadeResumo.titulosSemPedidoCents,
    filtroVendedor,
    vendedores: vendedoresFiltro,
    cortado,
    iaFase1,
  };

  const hora = Number(
    new Intl.DateTimeFormat("en-CA", { timeZone: fuso, hour: "2-digit", hour12: false }).format(
      new Date(agoraMs),
    ),
  );

  return (
    <IndicadoresClient
      dados={dados}
      nome={user.full_name}
      hora={hora}
      // spec 13 §6.1 (vinha da antiga /app/metrics): agent vê as próprias
      // (RLS); a comparação por atendente é manager+.
      canCompare={ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager}
      currentUserId={user.id}
    />
  );
}
