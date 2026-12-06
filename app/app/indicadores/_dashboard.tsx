"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { CrmSalesChart } from "@/components/nexus-ui/crm/crm-sales-chart";
import { apiClient } from "@/lib/api/client";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { useT } from "@/hooks/i18n/useT";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { comoMoeda } from "@/lib/format/moeda";
import {
  ChartLineUp,
  ChatsCircle,
  DotsThree,
  PencilSimple,
  Plus,
  Sparkle,
  Trash,
} from "@/lib/ui/icons";

import type { DadosIndicadores } from "./_indicadores";

type Painel = { nome: string; mes: string; vendedor: string };
type Custom = { nome: string; instrucoes: string; resposta: string };

type WidgetId = "evolucao" | "carteira" | "positivacao" | "abc" | "ecommerce" | "ranking" | "cidades";

const WIDGETS: {
  id: WidgetId;
  titulo: string;
  descricao: string;
  categoria: "Todos" | "Aquisição" | "Fidelização" | "Expansão";
}[] = [
  {
    id: "evolucao",
    titulo: "Evolução de venda",
    descricao: "Vendido no mês, objetivo, previsão e as duas comparações.",
    categoria: "Todos",
  },
  {
    id: "carteira",
    titulo: "Carteira de clientes",
    descricao: "Ativos, inativos, prospects e o ciclo médio da carteira.",
    categoria: "Fidelização",
  },
  {
    id: "positivacao",
    titulo: "Positivação",
    descricao: "Quantos clientes compraram no mês e a fatia da base.",
    categoria: "Fidelização",
  },
  {
    id: "abc",
    titulo: "Curva ABC de clientes",
    descricao: "Concentração de faturamento por faixa de cliente.",
    categoria: "Fidelização",
  },
  {
    id: "ecommerce",
    titulo: "E-commerce B2B",
    descricao: "Pedidos do e-commerce no período (sem fonte nesta instalação).",
    categoria: "Expansão",
  },
  {
    id: "ranking",
    titulo: "Quantidade e valor por vendedor",
    descricao: "Ranking do mês com ticket, meta e total por vendedor.",
    categoria: "Aquisição",
  },
  {
    id: "cidades",
    titulo: "Pedidos por cidade",
    descricao: "Quantidade de pedidos e valor total por cidade no mês.",
    categoria: "Aquisição",
  },
];

const PADRAO: WidgetId[] = ["evolucao", "carteira", "positivacao", "abc", "ecommerce", "ranking", "cidades"];

function brl(cents: number): string {
  return comoMoeda(cents, "BRL");
}

function barra(pct: number | null, cor: string, rotulo?: string) {
  const v = pct == null ? 0 : Math.min(100, Math.max(0, pct));
  return (
    <div
      className="h-2 w-full overflow-hidden rounded-full bg-muted"
      role="progressbar"
      aria-label={rotulo}
      aria-valuenow={Math.round(v)}
    >
      <div className={`${cor} h-full rounded-full`} style={{ width: `${v}%` }} />
    </div>
  );
}

const CORES_CARTEIRA = ["#16a34a", "#eab308", "#dc2626", "#9ca3af"];

/**
 * Cores do widget de Positivação, lidas no Mercos (2026-12-03): novos lilás,
 * ativos verde, inativos recentes amarelo e inativos antigos vermelho. A cor
 * não é decoração: é a mesma chave da legenda, então manter a ordem.
 */
const CORES_POSITIVACAO = ["#B47AC6", "#57D680", "#FFD54F", "#E57373"];

/** Rótulos curtos do mês, com a primeira letra maiúscula. */
function nomeDoMes(mes: string, tagDoIdioma: string): string {
  const [ano, m] = mes.split("-").map(Number);
  if (!ano || !m) return mes;
  const nome = new Intl.DateTimeFormat(tagDoIdioma, { month: "long" }).format(new Date(ano, m - 1, 1));
  return nome.charAt(0).toUpperCase() + nome.slice(1);
}

export function PainelIndicadores({ dados }: { dados: DadosIndicadores }) {
  const router = useRouter();
  const pathname = usePathname();
  const t = useT();
  const tagDoIdioma = useTagDeIdioma();
  const [mes, setMes] = React.useState(dados.mes);
  const [vendedor, setVendedor] = React.useState(dados.filtroVendedor);
  const [comparar, setComparar] = React.useState(false);
  const [navegando, startTransition] = React.useTransition();
  const [paineis, setPaineis] = React.useState<Painel[]>([]);
  const [painelAtual, setPainelAtual] = React.useState("");
  const [widgets, setWidgets] = React.useState<WidgetId[]>(PADRAO);
  const [custom, setCustom] = React.useState<Custom[]>([]);
  const [addAberto, setAddAberto] = React.useState(false);
  const [iaAberta, setIaAberta] = React.useState(false);
  const [compararAberto, setCompararAberto] = React.useState(false);
  const [salvarAberto, setSalvarAberto] = React.useState(false);
  const [editarAberto, setEditarAberto] = React.useState(false);
  const [nomePainel, setNomePainel] = React.useState("");
  const [buscaWidget, setBuscaWidget] = React.useState("");
  const [abaWidget, setAbaWidget] = React.useState<(typeof WIDGETS)[number]["categoria"]>("Todos");
  const [iaNome, setIaNome] = React.useState("");
  const [iaInstrucoes, setIaInstrucoes] = React.useState("");
  const [iaGerando, setIaGerando] = React.useState(false);

  const [ano, mesNumero] = mes.split("-");

  function aplicar(novoMes: string, novoVendedor: string) {
    const qs = new URLSearchParams();
    if (novoMes) qs.set("mes", novoMes);
    if (novoVendedor) qs.set("vendedor", novoVendedor);
    // A mesma tela vive em /app (porta) e /app/indicadores (link direto):
    // trocar o filtro não pode jogar quem está em /app para a outra rota.
    const base = pathname.startsWith("/app/indicadores") ? "/app/indicadores" : "/app";
    startTransition(() => {
      router.push(`${base}${qs.toString() ? `?${qs}` : ""}`);
    });
  }

  function trocarMes(novoMes: string) {
    setMes(novoMes);
    aplicar(novoMes, vendedor);
  }

  function trocarVendedor(novo: string) {
    setVendedor(novo);
    aplicar(mes, novo);
  }

  // Painéis, widgets e indicadores por IA vivem só na sessão: o Nexus ainda
  // não tem endpoint nem tabela para salvar o painel no servidor. Nada de
  // localStorage — persistir por navegador prometia algo que não é do produto.
  function alternarWidget(id: WidgetId) {
    setWidgets(widgets.includes(id) ? widgets.filter((w) => w !== id) : [...widgets, id]);
  }

  async function gerarIndicadorIA() {
    if (!iaNome.trim() || !iaInstrucoes.trim() || iaGerando) return;
    setIaGerando(true);
    try {
      const corpo = await apiClient.post<{ data: { resposta: string } }>(
        "/api/v1/indicadores/perguntar",
        { pergunta: iaInstrucoes.trim(), ano_mes: mes },
      );
      const novo = { nome: iaNome.trim(), instrucoes: iaInstrucoes.trim(), resposta: corpo.data.resposta };
      setCustom([...custom, novo]);
      setIaNome("");
      setIaInstrucoes("");
      setIaAberta(false);
    } catch (e) {
      showApiError(e);
    } finally {
      setIaGerando(false);
    }
  }

  function compartilhar() {
    const resumo = `${t("Painel de indicadores")} — ${dados.rotuloMes}: ${brl(dados.vendidoMes)} ${t("vendidos")}.`;
    const url = typeof window === "undefined" ? "" : window.location.href;
    window.open(`https://wa.me/?text=${encodeURIComponent(`${resumo} ${url}`)}`, "_blank", "noopener");
  }

  const vendedores = dados.vendedores;
  const totalFaturamento = dados.faturado + dados.naoFaturado;
  const ultima = dados.serie[dados.serie.length - 1];
  const comparacao = [
    { rotulo: t("Mês atual"), valor: dados.vendidoMes },
    { rotulo: t("Mês passado"), valor: ultima?.mesAnt ?? 0 },
    { rotulo: t("Mesmo mês do ano passado"), valor: ultima?.mesAno ?? 0 },
  ];

  const mostra = (id: WidgetId) => widgets.includes(id);


  return (
    <div className="space-y-4">
      <div className="rounded-xl border bg-card">
        <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <select
              aria-label={t("Painel")}
              value={painelAtual}
              onChange={(e) => {
                setPainelAtual(e.target.value);
                const p = paineis.find((x) => x.nome === e.target.value);
                if (p) {
                  setMes(p.mes);
                  setVendedor(p.vendedor);
                  aplicar(p.mes, p.vendedor);
                }
              }}
              className="h-10 min-w-0 flex-1 rounded-lg border border-border bg-background px-3 text-base font-semibold text-text sm:text-lg xl:max-w-[18rem]"
            >
              <option value="">
                {t("Painel")} {dados.nomeLoja}
              </option>
              {paineis.map((p) => (
                <option key={p.nome} value={p.nome}>
                  {p.nome}
                </option>
              ))}
            </select>
            <Button
              size="sm"
              variant="outline"
              className="hidden shrink-0 xl:inline-flex"
              onClick={() => setSalvarAberto(true)}
            >
              {t("Salvar vista")}
            </Button>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button size="sm" onClick={() => setAddAberto(true)} data-testid="adicionar-indicador">
              <Plus size={14} aria-hidden />
              <span className="xl:hidden">{t("Adicionar")}</span>
              <span className="hidden xl:inline">{t("Adicionar Indicador")}</span>
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="hidden xl:inline-flex"
              onClick={() => setIaAberta(true)}
              data-testid="indicador-ia"
            >
              <Sparkle size={14} aria-hidden /> {t("Indicador IA")}
              <span className="ml-1.5 rounded-full bg-success-bg px-1.5 py-0.5 text-[9px] font-semibold text-success-fg">
                {t("NOVO")}
              </span>
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="hidden xl:inline-flex"
              onClick={() => setCompararAberto(true)}
              data-testid="comparar-periodos"
            >
              <ChartLineUp size={14} aria-hidden /> {t("Comparar")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="hidden xl:inline-flex"
              aria-label={t("Compartilhar no WhatsApp")}
              onClick={compartilhar}
            >
              <ChatsCircle size={16} aria-hidden />
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outline" aria-label={t("Ações do painel")}>
                  <DotsThree size={18} aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem className="xl:hidden" onSelect={() => setSalvarAberto(true)}>
                  <Plus size={14} aria-hidden /> {t("Salvar vista")}
                </DropdownMenuItem>
                <DropdownMenuItem className="xl:hidden" onSelect={() => setIaAberta(true)}>
                  <Sparkle size={14} aria-hidden /> {t("Indicador IA")}
                </DropdownMenuItem>
                <DropdownMenuItem className="xl:hidden" onSelect={() => setCompararAberto(true)}>
                  <ChartLineUp size={14} aria-hidden /> {t("Comparar")}
                </DropdownMenuItem>
                <DropdownMenuItem className="xl:hidden" onSelect={compartilhar}>
                  <ChatsCircle size={14} aria-hidden /> {t("Compartilhar no WhatsApp")}
                </DropdownMenuItem>
                <DropdownMenuSeparator className="xl:hidden" />
                <DropdownMenuItem onSelect={() => setEditarAberto(true)}>
                  <PencilSimple size={14} aria-hidden /> {t("Editar painel")}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onSelect={() => {
                    const atual = painelAtual || paineis[0]?.nome;
                    if (atual) {
                      setPaineis(paineis.filter((p) => p.nome !== atual));
                      setPainelAtual("");
                    }
                  }}
                  className="text-error-fg focus:text-error-fg"
                >
                  <Trash size={14} aria-hidden /> {t("Excluir painel")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        <div
          role="group"
          aria-label={t("Filtrar por")}
          className="flex items-center gap-2 overflow-x-auto px-4 py-3"
          aria-busy={navegando}
        >
          <span className="hidden shrink-0 text-xs font-semibold tracking-wide text-muted-foreground sm:inline">
            {t("FILTRAR POR:")}
          </span>
          <select
            aria-label={t("Mês")}
            value={mesNumero}
            disabled={navegando}
            onChange={(e) => trocarMes(`${ano}-${e.target.value}`)}
            className="h-10 shrink-0 rounded-lg border border-border bg-background px-3 text-sm"
          >
            {Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, "0")).map((m) => (
              <option key={m} value={m}>
                {nomeDoMes(`${ano}-${m}`, tagDoIdioma)}
              </option>
            ))}
          </select>
          <select
            aria-label={t("Ano")}
            value={ano}
            disabled={navegando}
            onChange={(e) => trocarMes(`${e.target.value}-${mesNumero}`)}
            className="h-10 shrink-0 rounded-lg border border-border bg-background px-3 text-sm"
          >
            {[Number(ano) - 1, Number(ano), Number(ano) + 1].map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
          <select
            aria-label={t("Vendedor")}
            value={vendedor}
            disabled={navegando}
            onChange={(e) => trocarVendedor(e.target.value)}
            className="h-10 min-w-[12rem] shrink-0 rounded-lg border border-border bg-background px-3 text-sm"
          >
            <option value="">{t("Todos os vendedores")}</option>
            {vendedores.map((v) => (
              <option key={v.id} value={v.id}>
                {v.nome}
              </option>
            ))}
          </select>
        </div>
      </div>

      {mostra("evolucao") && (
        <>
          <CrmSalesChart
            layout="wide"
            pontos={dados.serie.map((s) => ({
              dia: s.dia,
              vendidoAc: s.vendaAc,
              metaAc: s.metaAc,
              projecao: s.projecao,
              mesAnt: s.mesAnt,
              mesAno: s.mesAno,
            }))}
            metaAc={dados.objetivo ?? 0}
            projecao={dados.serie[dados.serie.length - 1]?.projecao ?? null}
            previsaoMes={dados.previsaoMes}
            mes={dados.mes}
            diaHoje={dados.diaHoje}
            vendidoMes={dados.vendidoMes}
            vendidoHoje={dados.vendidoHoje}
            objetivo={dados.objetivo}
            pctObjetivo={dados.pctObjetivo}
            necessarioDia={dados.necessarioDia}
            diasUteisRestantes={dados.diasUteisRestantes}
            comparar={{ ativo: comparar, onToggle: () => setComparar((v) => !v) }}
            ehMesAtual={dados.ehMesAtual}
            mesAtual={dados.mesAtual}
          />
        </>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        {mostra("carteira") && (
          <Card className="p-4">
            <p className="mb-1 text-sm font-semibold tracking-wide">{t("CARTEIRA DE CLIENTES")}</p>
            <p className="mb-3 text-center text-3xl font-semibold tabular-nums">
              {dados.carteira.total}
              <span className="block text-xs font-normal text-muted-foreground">{t("clientes")}</span>
            </p>
            <div className="h-48">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={[
                      { nome: t("Ativos"), valor: dados.carteira.ativos },
                      { nome: t("Inativos recentes"), valor: dados.carteira.inativosRecentes },
                      { nome: t("Inativos antigos"), valor: dados.carteira.inativosAntigos },
                      { nome: t("Prospects"), valor: dados.carteira.prospects },
                    ]}
                    dataKey="valor"
                    nameKey="nome"
                    innerRadius={52}
                    outerRadius={72}
                    paddingAngle={2}
                  >
                    {[0, 1, 2, 3].map((i) => (
                      <Cell key={i} fill={CORES_CARTEIRA[i]} />
                    ))}
                  </Pie>
                  <Tooltip />
                  <Legend formatter={(valor) => <span className="text-text-muted">{valor}</span>} />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              {t("Ciclo médio")}: {dados.carteira.cicloDias} {t("dias")}
            </p>
          </Card>
        )}

        {mostra("positivacao") && (
          <Card className="p-4">
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-sm font-semibold tracking-wide">{t("POSITIVAÇÃO")}</p>
              <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                {nomeDoMes(dados.mes, tagDoIdioma).toUpperCase()} {t("DE")} {ano}
              </span>
            </div>

            {/* Rosca do Mercos: o número do centro é o total positivado; as
                quatro fatias são a situação do cliente ANTES da compra. */}
            <div className="relative mt-2 h-56">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={[
                      { nome: t("Novos"), valor: dados.positivacao.novos },
                      { nome: t("Ativos"), valor: dados.positivacao.ativos },
                      { nome: t("Inativos recentes"), valor: dados.positivacao.inativosRecentes },
                      { nome: t("Inativos antigos"), valor: dados.positivacao.inativosAntigos },
                    ]}
                    dataKey="valor"
                    nameKey="nome"
                    innerRadius={58}
                    outerRadius={80}
                    paddingAngle={2}
                  >
                    {CORES_POSITIVACAO.map((cor) => (
                      <Cell key={cor} fill={cor} />
                    ))}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-3xl font-semibold tabular-nums">
                  {dados.positivacao.compraram}
                </span>
                <span className="text-center text-[11px] leading-tight text-muted-foreground">
                  {t("Clientes")}
                  <br />
                  {t("positivados")}
                </span>
              </div>
            </div>

            <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
              {[
                { nome: t("Novos"), valor: dados.positivacao.novos },
                { nome: t("Ativos"), valor: dados.positivacao.ativos },
                { nome: t("Inativos recentes"), valor: dados.positivacao.inativosRecentes },
                { nome: t("Inativos antigos"), valor: dados.positivacao.inativosAntigos },
              ].map((s, i) => (
                <div key={s.nome} className="flex min-w-0 items-center gap-1.5">
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: CORES_POSITIVACAO[i] }}
                  />
                  <span className="truncate text-muted-foreground">{s.nome}</span>
                  <span className="ml-auto font-semibold tabular-nums">{s.valor}</span>
                </div>
              ))}
            </div>

            <p className="mt-3 text-xs text-muted-foreground">
              <strong className="text-foreground">{dados.positivacao.pct.toFixed(1)}%</strong>{" "}
              {t("dos clientes ativos foram positivados neste mês")}
            </p>
            <p className="text-xs text-muted-foreground">
              {t("Antigos que voltaram")}:{" "}
              <strong className="tabular-nums text-foreground">
                {dados.positivacao.inativosRecentes + dados.positivacao.inativosAntigos}
              </strong>
            </p>
            <Link
              href="/app/carteira"
              className="mt-2 inline-block text-xs underline underline-offset-4"
            >
              {t("Detalhar positivação")}
            </Link>

            <div className="mt-4 border-t pt-3 text-sm">
              <p className="text-xs font-semibold tracking-wide">{t("FATURADO X NÃO FATURADO")}</p>
              <p className="mt-1 flex justify-between">
                <span>{t("Faturado")}</span>
                <strong className="tabular-nums">{brl(dados.faturado)}</strong>
              </p>
              <p className="mt-1 flex justify-between">
                <span>{t("Não faturado")}</span>
                <strong className="tabular-nums">{brl(dados.naoFaturado)}</strong>
              </p>
              {barra(
                totalFaturamento > 0 ? (dados.faturado / totalFaturamento) * 100 : 0,
                "bg-success",
                t("Faturado x não faturado"),
              )}
            </div>
          </Card>
        )}

        {mostra("abc") && (
          <Card className="p-4">
            <p className="mb-3 text-sm font-semibold tracking-wide">{t("CURVA ABC DE CLIENTES")}</p>
            <div className="space-y-3">
              {dados.abc.faixas.map((f, i) => (
                <div key={f.faixa}>
                  <div className="flex justify-between text-sm">
                    <span className="font-medium">
                      {t("Curva")} {f.faixa}
                    </span>
                    <span className="text-muted-foreground tabular-nums">
                      {f.clientes} {t("clientes")} · {brl(f.cents)} ({f.pct.toFixed(1)}%)
                    </span>
                  </div>
                  <div className="mt-1">
                    {barra(f.pct, ["bg-sky-600", "bg-sky-400", "bg-slate-400"][i % 3] ?? "bg-slate-400")}
                  </div>
                </div>
              ))}
            </div>
          </Card>
        )}

        {mostra("ecommerce") && (
          <Card className="flex min-h-[12rem] flex-col justify-center p-4 text-center">
            <p className="text-sm font-semibold tracking-wide">{t("E-COMMERCE B2B")}</p>
            <p className="mt-2 text-sm text-muted-foreground">
              {t("Nenhuma loja de e-commerce conectada nesta instalação. O widget aparece quando houver fonte de pedidos online.")}
            </p>
          </Card>
        )}
      </div>

      {mostra("ranking") && (
        <Card className="p-4">
          <p className="mb-3 text-sm font-semibold tracking-wide">
            {t("QUANTIDADE E VALOR POR VENDEDOR")}
          </p>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("Vendedor")}</TableHead>
                  <TableHead className="text-right">{t("Pedidos")}</TableHead>
                  <TableHead className="text-right">{t("Ticket médio")}</TableHead>
                  <TableHead className="text-right">{t("Total")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {dados.ranking.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="font-medium">{r.nome}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.qtd}</TableCell>
                    <TableCell className="text-right tabular-nums">{brl(r.ticket)}</TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">{brl(r.total)}</TableCell>
                  </TableRow>
                ))}
                {dados.ranking.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={4} className="text-center">
                      {t("Sem vendas no período.")}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </Card>
      )}

      {mostra("cidades") && (
        <Card className="p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold tracking-wide">{t("PEDIDOS POR CIDADE")}</p>
            <span className="text-xs text-muted-foreground">
              {t("Mês selecionado")} · {dados.cidadesTotais.pedidos} {t("pedidos")}
            </span>
          </div>
          <div className="max-h-80 overflow-y-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("Cidade")}</TableHead>
                  <TableHead className="text-right">{t("Pedidos")}</TableHead>
                  <TableHead className="text-right">{t("Valor")}</TableHead>
                  <TableHead className="text-right">{t("Faturado")}</TableHead>
                  <TableHead className="text-right">{t("Recebido")}</TableHead>
                  <TableHead className="text-right">{t("%")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {dados.cidades.map((c) => (
                  <TableRow key={c.chave}>
                    <TableCell className="font-medium">
                      {c.cidade === "Sem cidade"
                        ? t("Sem cidade")
                        : c.uf
                          ? `${c.cidade} / ${c.uf}`
                          : `${c.cidade} (${t("sem UF")})`}
                      {c.ufDivergente ? (
                        <span
                          className="ml-2 text-[10px] font-medium text-warning-fg"
                          title={t("O mesmo nome aparece com mais de uma UF no período; confira o cadastro.")}
                        >
                          {t("UF divergente")}
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{c.pedidos}</TableCell>
                    <TableCell className="text-right tabular-nums">{brl(c.totalPedidosCents)}</TableCell>
                    <TableCell className="text-right tabular-nums">{brl(c.faturadoCents)}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {c.recebidoCents == null ? "—" : brl(c.recebidoCents)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {c.participacaoPct == null ? "—" : `${c.participacaoPct.toFixed(1)}%`}
                    </TableCell>
                  </TableRow>
                ))}
                {dados.cidades.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={6} className="text-center">
                      {t("Nenhum pedido no mês.")}
                    </TableCell>
                  </TableRow>
                )}
                {dados.cidades.length > 0 && (
                  <TableRow>
                    <TableCell className="font-semibold">{t("Total")}</TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">
                      {dados.cidadesTotais.pedidos}
                    </TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">
                      {brl(dados.cidadesTotais.totalPedidosCents)}
                    </TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">
                      {brl(dados.cidadesTotais.faturadoCents)}
                    </TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">
                      {brl(dados.cidadesTotais.recebidoCents)}
                    </TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">
                      {dados.cidadesTotais.totalPedidosCents > 0 ? "100,0%" : "—"}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            {t("Cidade vem do cadastro do cliente; pedidos sem cidade aparecem como “Sem cidade”.")}
            {dados.titulosSemPedidoQtd > 0
              ? ` ${dados.titulosSemPedidoQtd} ${t("título(s) sem pedido")}: ${brl(dados.titulosSemPedidoCents)}.`
              : ""}
          </p>
          {dados.cidadesCortado ? (
            <p className="mt-1 text-xs text-warning-fg">
              {t("A consulta atingiu 20.000 pedidos: o total por cidade está incompleto.")}
            </p>
          ) : null}
        </Card>
      )}

      {custom.map((c) => (
        <Card key={c.nome} className="p-4">
          <p className="text-sm font-semibold tracking-wide">{c.nome}</p>
          <p className="mt-2 text-sm whitespace-pre-wrap">{c.resposta}</p>
        </Card>
      ))}

      <button
        type="button"
        onClick={() => setAddAberto(true)}
        className="flex min-h-20 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-border text-sm text-muted-foreground hover:bg-muted/40"
      >
        <Plus size={16} aria-hidden /> {t("Adicionar Indicador")}
      </button>

      {/* Adicionar Indicador */}
      <Dialog open={addAberto} onOpenChange={setAddAberto}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>{t("Adicionar Indicador")}</DialogTitle>
            <DialogDescription>
              {t("Indicadores para todos os momentos da sua estratégia comercial")}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1">
              {(["Todos", "Aquisição", "Fidelização", "Expansão"] as const).map((c) => (
                <Button
                  key={c}
                  size="sm"
                  variant={abaWidget === c ? "default" : "ghost"}
                  onClick={() => setAbaWidget(c)}
                >
                  {t(c)}
                </Button>
              ))}
            </div>
            <Input
              value={buscaWidget}
              onChange={(e) => setBuscaWidget(e.target.value)}
              placeholder={t("Buscar um indicador")}
              className="h-9 w-56"
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {WIDGETS.filter(
              (w) =>
                (abaWidget === "Todos" || w.categoria === abaWidget) &&
                w.titulo.toLowerCase().includes(buscaWidget.trim().toLowerCase()),
            ).map((w) => {
              const ativo = widgets.includes(w.id);
              return (
                <div key={w.id} className="flex flex-col justify-between rounded-xl border p-3">
                  <div>
                    <p className="text-sm font-semibold">{t(w.titulo)}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{t(w.descricao)}</p>
                  </div>
                  <Button
                    size="sm"
                    variant={ativo ? "outline" : "default"}
                    className="mt-3 self-start"
                    onClick={() => alternarWidget(w.id)}
                  >
                    {ativo ? t("Remover") : t("Adicionar")}
                  </Button>
                </div>
              );
            })}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setAddAberto(false)}>
              {t("Fechar")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Indicador IA */}
      <Dialog open={iaAberta} onOpenChange={setIaAberta}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t("Indicador por IA")}</DialogTitle>
            <DialogDescription>{t("Descreva o indicador que deseja criar")}</DialogDescription>
          </DialogHeader>
          <label className="block text-xs font-medium" htmlFor="ia-nome">
            {t("Nome personalizado do indicador")}
          </label>
          <Input
            id="ia-nome"
            value={iaNome}
            onChange={(e) => setIaNome(e.target.value)}
            placeholder={t("Exemplo: Comparativo de vendas")}
          />
          <label className="block text-xs font-medium" htmlFor="ia-instrucoes">
            {t("Instruções para a IA criar o indicador")}
          </label>
          <Textarea
            id="ia-instrucoes"
            rows={5}
            value={iaInstrucoes}
            onChange={(e) => setIaInstrucoes(e.target.value)}
            placeholder={t("Exemplo: apresentar o desempenho de vendas por estado, nos últimos 3 meses.")}
          />
          <div className="flex flex-wrap gap-2">
            {[
              "Comparativo de vendas",
              "Ranking de clientes por vendas",
              "Valor vendido por estado",
              "Vendedores sem pedido",
            ].map((ideia) => (
              <button
                key={ideia}
                type="button"
                className="rounded-full border px-3 py-1 text-xs hover:bg-muted"
                onClick={() => setIaInstrucoes(ideia)}
              >
                {t(ideia)}
              </button>
            ))}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setIaAberta(false)}>
              {t("Cancelar")}
            </Button>
            <Button
              onClick={() => void gerarIndicadorIA()}
              disabled={iaGerando || !iaNome.trim() || !iaInstrucoes.trim()}
            >
              <Sparkle size={14} aria-hidden /> {iaGerando ? t("Gerando…") : t("Gerar Indicador")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Comparar */}
      <Dialog open={compararAberto} onOpenChange={setCompararAberto}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{t("Comparar período")}</DialogTitle>
            <DialogDescription>
              {t("Vendas do mês contra as duas referências disponíveis na série.")}
            </DialogDescription>
          </DialogHeader>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("Período")}</TableHead>
                <TableHead className="text-right">{t("Vendido")}</TableHead>
                <TableHead className="text-right">{t("Variação")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {comparacao.map((c, i) => {
                const base = comparacao[2]?.valor ?? 0;
                // A variação só é honesta para o mês atual contra o mesmo mês
                // do ano passado; as outras linhas são referência, não base.
                const pct = i === 0 && base > 0 ? ((c.valor - base) / base) * 100 : null;
                return (
                  <TableRow key={c.rotulo}>
                    <TableCell>{c.rotulo}</TableCell>
                    <TableCell className="text-right tabular-nums">{brl(c.valor)}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {pct == null ? "—" : `${pct > 0 ? "+" : ""}${pct.toFixed(2)}%`}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <p className="text-xs text-muted-foreground">
            {t("A comparação usa a janela de 14 meses já carregada pela plataforma.")}
          </p>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setCompararAberto(false)}>
              {t("Fechar")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Salvar vista */}
      <Dialog open={salvarAberto} onOpenChange={setSalvarAberto}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("Salvar esta vista como painel")}</DialogTitle>
            <DialogDescription>
              {t("Nesta versão o painel vale só para esta sessão. Salvar no servidor é um próximo passo.")}
            </DialogDescription>
          </DialogHeader>
          <Input
            value={nomePainel}
            onChange={(e) => setNomePainel(e.target.value)}
            placeholder={t("Nome do painel…")}
          />
          <DialogFooter>
            <Button variant="ghost" onClick={() => setSalvarAberto(false)}>
              {t("Cancelar")}
            </Button>
            <Button
              disabled={!nomePainel.trim()}
              onClick={() => {
                setPaineis([
                  { nome: nomePainel.trim(), mes, vendedor },
                  ...paineis.filter((p) => p.nome !== nomePainel.trim()),
                ]);
                setPainelAtual(nomePainel.trim());
                setNomePainel("");
                setSalvarAberto(false);
              }}
            >
              {t("Salvar painel")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={editarAberto} onOpenChange={setEditarAberto}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("Editar painel")}</DialogTitle>
            <DialogDescription>
              {t("Nesta versão o painel vale só para esta sessão; ainda não há gravação no servidor.")}
            </DialogDescription>
          </DialogHeader>
          <Input
            value={nomePainel}
            onChange={(e) => setNomePainel(e.target.value)}
            placeholder={t("Nome do painel…")}
          />
          <DialogFooter>
            <Button variant="ghost" onClick={() => setEditarAberto(false)}>
              {t("Cancelar")}
            </Button>
            <Button
              disabled={!nomePainel.trim()}
              onClick={() => {
                const atual = painelAtual || paineis[0]?.nome;
                if (atual) {
                  setPaineis([
                    { nome: nomePainel.trim(), mes, vendedor },
                    ...paineis.filter((p) => p.nome !== atual && p.nome !== nomePainel.trim()),
                  ]);
                } else {
                  setPaineis([{ nome: nomePainel.trim(), mes, vendedor }]);
                }
                setPainelAtual(nomePainel.trim());
                setNomePainel("");
                setEditarAberto(false);
              }}
            >
              {t("Salvar")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
