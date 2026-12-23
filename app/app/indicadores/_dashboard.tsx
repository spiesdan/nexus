"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";

import { Badge } from "@/components/ui/badge";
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
  TableCaption,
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
import { formatarParticipacao } from "@/lib/indicadores/participacao";
import {
  CaretRight,
  ChartLineUp,
  Warning,
  Info,
  ChatsCircle,
  DotsThree,
  PencilSimple,
  Plus,
  Sparkle,
  Trash,
} from "@/lib/ui/icons";

import type { DadosIndicadores } from "./_indicadores";
import {
  ORDEM_PADRAO,
  ordenarCidades as ordenarLinhasDeCidades,
  type ChaveDeOrdemCidade,
  type DirecaoDeOrdem,
} from "./_ordenacao-cidades";
import {
  chavesDeHomonimos,
  hrefDeRevisaoDaCidade,
  temLinkDeRevisao,
  temSeloRevisar,
} from "./_cidades-classificacao";

type Painel = { nome: string; mes: string; vendedor: string };
type Custom = { nome: string; instrucoes: string; resposta: string };

type WidgetId =
  "evolucao" | "carteira" | "positivacao" | "abc" | "ecommerce" | "ranking" | "cidades";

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
    descricao: "Quantidade de pedidos e valor total por cidade no dia e no mês.",
    categoria: "Aquisição",
  },
];

const PADRAO: WidgetId[] = [
  "evolucao",
  "carteira",
  "positivacao",
  "abc",
  "ecommerce",
  "ranking",
  "cidades",
];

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
 * Séries do widget de Positivação: os quatro papéis oficiais de gráfico
 * (`--color-chart-1..4`), que mudam com o tema. A cor não é decoração: é a
 * mesma chave do gráfico e da legenda, então manter a ordem.
 */
const CORES_POSITIVACAO = [
  "var(--color-chart-1)",
  "var(--color-chart-2)",
  "var(--color-chart-3)",
  "var(--color-chart-4)",
];

/** Rótulos curtos do mês, com a primeira letra maiúscula. */
function nomeDoMes(mes: string, tagDoIdioma: string): string {
  const [ano, m] = mes.split("-").map(Number);
  if (!ano || !m) return mes;
  const nome = new Intl.DateTimeFormat(tagDoIdioma, { month: "long" }).format(
    new Date(ano, m - 1, 1),
  );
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
  const [cidadeModo, setCidadeModo] = React.useState<"mes" | "dia">("mes");
  const [cidadeOrdem, setCidadeOrdem] = React.useState<ChaveDeOrdemCidade>(ORDEM_PADRAO.chave);
  const [cidadeDir, setCidadeDir] = React.useState<DirecaoDeOrdem>(ORDEM_PADRAO.direcao);
  const [verTodasCidades, setVerTodasCidades] = React.useState(false);

  const [ano, mesNumero] = mes.split("-");
  const catalogoDeIndicadoresAtivo = dados.iaFase1?.o08 === true;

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
      const novo = {
        nome: iaNome.trim(),
        instrucoes: iaInstrucoes.trim(),
        resposta: corpo.data.resposta,
      };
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
    window.open(
      `https://wa.me/?text=${encodeURIComponent(`${resumo} ${url}`)}`,
      "_blank",
      "noopener",
    );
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

  // ─── PEDIDOS POR CIDADE (Fase 2) ──────────────────────────────────────
  //
  const cidadesDoPeriodo = dados.cidades
    .map((c) => {
      const dia = c.dia;
      const pedidosPeriodo = cidadeModo === "dia" ? dia.pedidos : c.pedidos;
      const totalPedidosPeriodo =
        cidadeModo === "dia" ? (dia?.totalPedidosCents ?? 0) : c.totalPedidosCents;
      const faturadoPeriodo = cidadeModo === "dia" ? dia.faturadoCents : c.faturadoCents;
      return {
        ...c,
        pedidosPeriodo,
        totalPedidosPeriodo,
        faturadoPeriodo,
        recebidoPeriodo:
          cidadeModo === "dia" ? (dia?.recebidoCents ?? null) : (c.recebidoCents ?? null),
        clientesPeriodo: cidadeModo === "dia" ? (dia?.clientes ?? null) : (c.clientes ?? null),
        ufDivergentePeriodo:
          cidadeModo === "dia" ? Boolean(dia?.ufDivergente) : Boolean(c.ufDivergente),
        semCidade: c.cidade === "Sem cidade",
      };
    })
    .filter((c) => c.pedidosPeriodo > 0);
  // A API já entrega a participação com maior resto, por período. A tela não
  // recalcula: trocar o denominador é uma decisão de produto, não de render.
  const comParticipacao = cidadesDoPeriodo.map((c) => ({
    ...c,
    participacao: cidadeModo === "dia" ? c.dia.participacaoPct : c.participacaoPct,
  }));
  // Homônimo legítimo: mesmo nome, códigos IBGE diferentes (Irati/PR × SC,
  // Palmeira/PR × SC). Não depende de `revisar` — nome que não resolve não é
  // marcado como homônimo, recebe o selo de revisão.
  const homonimos = chavesDeHomonimos(comParticipacao);
  const semCidade = comParticipacao.find((c) => c.semCidade) ?? null;
  const cidadesRanqueadas = ordenarLinhasDeCidades(
    comParticipacao.filter((c) => !c.semCidade),
    cidadeOrdem,
    cidadeDir,
  );
  // Top-10 só quando há ranking de FATURAMENTO de verdade. Cidade sem nota
  // (faturado 0) não entra num "maior faturamento": cortar em 10 entre zeros
  // esconderia justamente as cidades que o operador precisa ver/corrigir.
  const comFaturamento = cidadesRanqueadas.filter((c) => (c.faturadoPeriodo ?? 0) > 0).length;
  const temTopN = cidadesRanqueadas.length > 10 && comFaturamento >= 10;
  const cidadesVisiveis =
    verTodasCidades || !temTopN ? cidadesRanqueadas : cidadesRanqueadas.slice(0, 10);
  const cidadesParaTabela = semCidade ? [...cidadesVisiveis, semCidade] : cidadesVisiveis;
  // Rodapé e faixa-resumo vêm dos TOTAIS DA API, que já fecham todas as
  // cidades no período. Recalcular no cliente só criaria um segundo número
  // para a mesma pergunta — e um deles ficaria errado no dia do corte.
  const totaisDoPeriodo = cidadeModo === "dia" ? dados.cidadesTotais.dia : dados.cidadesTotais;
  // Sem cidade no período não há "total do período": zero/— são a verdade, e
  // mostrar o total do outro recorte (ou um total velho) seria número enganoso.
  const semPedidosNoPeriodo = cidadesDoPeriodo.length === 0;
  const totalPedidosPeriodo = semPedidosNoPeriodo
    ? 0
    : (totaisDoPeriodo?.totalPedidosCents ??
      cidadesDoPeriodo.reduce((s, c) => s + c.totalPedidosPeriodo, 0));
  const totalPedidosQtdPeriodo = semPedidosNoPeriodo
    ? 0
    : (totaisDoPeriodo?.pedidos ?? cidadesDoPeriodo.reduce((s, c) => s + c.pedidosPeriodo, 0));
  const totalFaturadoPeriodo = semPedidosNoPeriodo
    ? null
    : (totaisDoPeriodo?.faturadoCents ??
      cidadesDoPeriodo.reduce<number | null>(
        (soma, c) => (c.faturadoPeriodo == null ? soma : (soma ?? 0) + c.faturadoPeriodo),
        null,
      ));
  const totalRecebidoPeriodo = semPedidosNoPeriodo
    ? null
    : (totaisDoPeriodo?.recebidoCents ??
      cidadesDoPeriodo.reduce<number | null>((soma, c) => {
        if (c.recebidoPeriodo == null) return soma;
        return (soma ?? 0) + c.recebidoPeriodo;
      }, null));
  const totalClientesPeriodo = semPedidosNoPeriodo
    ? 0
    : (totaisDoPeriodo?.clientes ??
      cidadesDoPeriodo.reduce((s, c) => s + (c.clientesPeriodo ?? 0), 0));
  const totalCidades = cidadesRanqueadas.length + (semCidade ? 1 : 0);

  function ordenarCidades(chave: typeof cidadeOrdem) {
    if (cidadeOrdem === chave) setCidadeDir((d) => (d === "desc" ? "asc" : "desc"));
    else {
      setCidadeOrdem(chave);
      setCidadeDir("desc");
    }
  }

  function ariaSort(chave: typeof cidadeOrdem): "ascending" | "descending" | "none" {
    if (cidadeOrdem !== chave) return "none";
    return cidadeDir === "asc" ? "ascending" : "descending";
  }

  function hrefDaCidade(c: (typeof comParticipacao)[number]): string {
    if (c.semCidade) return "/app/pedidos?sem_cidade=1";
    const cidade = encodeURIComponent(c.cidade);
    const uf = c.uf ? `&uf=${encodeURIComponent(c.uf)}` : "";
    // UF divergente é dado faltando no cadastro: o caminho é corrigir SÓ os
    // contatos errados daquela cidade (filtro próprio), não abrir a cidade
    // inteira como se todo mundo estivesse com a UF trocada.
    if (c.ufDivergentePeriodo) {
      const alvo = c.revisao?.uf ?? c.uf;
      const variantes = c.revisao?.variantes?.length ? c.revisao.variantes : [c.cidade];
      const params = new URLSearchParams();
      // A lista é a das GRAFIAS: quem cadastrou "IMBITUVA" também precisa
      // aparecer para correção, não só a variante mais comum.
      for (const variante of variantes) params.append("cidade", variante);
      // NÃO mandar `uf`: o handler ANDa `uf` com `uf_divergente_de`, e a UF
      // resolvida é justamente a que esses contatos NÃO têm. Mandar as duas dá
      // zero por construção. O filtro da linha divergente é só o "diferente de".
      if (alvo) params.set("uf_divergente_de", alvo);
      return `/app/contacts?${params.toString()}`;
    }
    return `/app/pedidos?cidade=${cidade}${uf}`;
  }

  function abrirCidade(c: (typeof comParticipacao)[number]) {
    router.push(hrefDaCidade(c));
  }

  /** Chave estável para o e2e e para o React: cidade+UF, sem acento/espaço. */
  function chaveDaCidade(c: (typeof comParticipacao)[number]): string {
    if (c.semCidade) return "sem-cidade";
    if (c.chave && c.chave !== "__sem_cidade__") return c.chave.replace(/[^a-z0-9]+/gi, "-");
    const normalizar = (v: string) =>
      v
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
    return `${normalizar(c.cidade)}-${normalizar(c.uf ?? "sem-uf")}`;
  }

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
            {catalogoDeIndicadoresAtivo ? (
              <Button
                size="sm"
                variant="outline"
                className="hidden xl:inline-flex"
                onClick={() => setIaAberta(true)}
                data-testid="indicador-ia"
              >
                <Sparkle size={14} aria-hidden /> {t("Perguntar aos indicadores")}
              </Button>
            ) : null}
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
                {catalogoDeIndicadoresAtivo ? (
                  <DropdownMenuItem className="xl:hidden" onSelect={() => setIaAberta(true)}>
                    <Sparkle size={14} aria-hidden /> {t("Perguntar aos indicadores")}
                  </DropdownMenuItem>
                ) : null}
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
              <span className="block text-xs font-normal text-muted-foreground">
                {t("clientes")}
              </span>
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
              <span className="text-[12px] font-medium tracking-wide text-muted-foreground uppercase">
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
                <span className="text-center text-[12px] leading-tight text-muted-foreground">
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
              <strong className="text-foreground tabular-nums">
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
                    {barra(
                      f.pct,
                      ["bg-sky-600", "bg-sky-400", "bg-slate-400"][i % 3] ?? "bg-slate-400",
                      `${t("Curva")} ${f.faixa}`,
                    )}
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
              {t(
                "Nenhuma loja de e-commerce conectada nesta instalação. O widget aparece quando houver fonte de pedidos online.",
              )}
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
                    <TableCell className="text-right font-semibold tabular-nums">
                      {brl(r.total)}
                    </TableCell>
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
        <Card className="p-4" id="widget-cidades" data-testid="pedidos-por-cidade">
          <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-sm font-semibold tracking-wide">{t("PEDIDOS POR CIDADE")}</p>
              <p className="mt-0.5 text-xs text-muted-foreground" aria-live="polite">
                {cidadeModo === "dia" ? t("Hoje") : t("Mês")} ·{" "}
                {totalCidades === 1 ? t("1 cidade") : `${totalCidades} ${t("cidades")}`}
              </p>
            </div>
            <div
              className="flex rounded-lg border p-0.5"
              role="tablist"
              aria-label={t("Período do resumo por cidade")}
            >
              {(["dia", "mes"] as const).map((modo) => (
                <button
                  key={modo}
                  type="button"
                  role="tab"
                  aria-selected={cidadeModo === modo}
                  onClick={() => setCidadeModo(modo)}
                  className={
                    cidadeModo === modo
                      ? "rounded-md bg-text px-3 py-1 text-xs font-semibold text-background"
                      : "rounded-md px-3 py-1 text-xs text-muted-foreground hover:text-text"
                  }
                >
                  {modo === "dia" ? t("Hoje") : t("Mês")}
                </button>
              ))}
            </div>
          </div>

          {dados.cidadesErro ? (
            <div className="rounded-xl border border-error/40 bg-error-bg p-3 text-sm text-error-fg">
              <p className="font-medium">{t("Não foi possível carregar os pedidos por cidade.")}</p>
              <p className="mt-0.5 text-xs">{dados.cidadesErro}</p>
              <Button size="sm" variant="outline" className="mt-2" onClick={() => router.refresh()}>
                {t("Tentar de novo")}
              </Button>
            </div>
          ) : dados.cidadesCarregando ? (
            <p className="py-6 text-center text-sm text-muted-foreground" role="status">
              {t("Carregando os pedidos por cidade…")}
            </p>
          ) : (
            <>
              {/* Totais de TODAS as cidades, não do top-N. Sem pedido no
                  período, o resumo sai de cena: zero não é resultado. */}
              {semPedidosNoPeriodo ? null : (
                <dl className="grid grid-cols-2 gap-2 rounded-xl border bg-surface p-3 sm:grid-cols-5">
                  <div>
                    <dt className="text-[12px] font-semibold tracking-wide text-muted-foreground uppercase">
                      {t("Pedidos")}
                    </dt>
                    <dd className="mt-0.5 text-lg font-semibold tabular-nums">
                      {totalPedidosQtdPeriodo}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[12px] font-semibold tracking-wide text-muted-foreground uppercase">
                      {t("Valor dos pedidos")}
                    </dt>
                    <dd className="mt-0.5 text-lg font-semibold tabular-nums">
                      {brl(totalPedidosPeriodo)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[12px] font-semibold tracking-wide text-muted-foreground uppercase">
                      {t("Faturado")}
                    </dt>
                    <dd className="mt-0.5 text-lg font-semibold tabular-nums">
                      {totalFaturadoPeriodo == null ? "—" : brl(totalFaturadoPeriodo)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[12px] font-semibold tracking-wide text-muted-foreground uppercase">
                      {t("Recebido (já recebido destes pedidos)")}
                    </dt>
                    <dd className="mt-0.5 text-lg font-semibold tabular-nums">
                      {totalRecebidoPeriodo == null ? "—" : brl(totalRecebidoPeriodo)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[12px] font-semibold tracking-wide text-muted-foreground uppercase">
                      {t("Clientes")}
                    </dt>
                    <dd className="mt-0.5 text-lg font-semibold tabular-nums">
                      {totalClientesPeriodo}
                    </dd>
                  </div>
                </dl>
              )}

              {semPedidosNoPeriodo ? null : (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[12px] text-muted-foreground">
                    {t("Ordenado por")}{" "}
                    <strong className="font-medium text-text">
                      {cidadeOrdem === "faturado"
                        ? t("Faturado")
                        : cidadeOrdem === "pedidos"
                          ? t("Pedidos")
                          : cidadeOrdem === "recebido"
                            ? t("Recebido")
                            : cidadeOrdem === "participacao"
                              ? t("Participação")
                              : t("Clientes")}
                    </strong>{" "}
                    {cidadeDir === "desc" ? "↓" : "↑"}
                  </p>
                  {temTopN ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="min-h-11"
                      aria-expanded={verTodasCidades}
                      onClick={() => setVerTodasCidades((v) => !v)}
                    >
                      {verTodasCidades
                        ? t("Mostrar as 10 maiores")
                        : `${t("Ver todas")} (${cidadesRanqueadas.length})`}
                    </Button>
                  ) : null}
                </div>
              )}

              <div className="mt-1 overflow-x-hidden">
                <Table role="table" className="table-fixed text-xs max-sm:block sm:text-sm">
                  <TableCaption className="sr-only">
                    {`${t("Pedidos por cidade")}, ${cidadeModo === "dia" ? t("Hoje") : t("Mês")}, ${totalCidades} ${t("cidades")}`}
                  </TableCaption>
                  <TableHeader className="max-sm:block">
                    <TableRow className="max-sm:flex max-sm:flex-wrap max-sm:gap-x-3 max-sm:gap-y-1 max-sm:[&>th]:w-auto max-sm:[&>th]:flex-none">
                      <TableHead className="w-[24%]">{t("Cidade")}</TableHead>
                      <TableHead className="w-[10%] sm:w-[5%]">{t("UF")}</TableHead>
                      <TableHead className="w-[8%] text-right" aria-sort={ariaSort("pedidos")}>
                        <button
                          type="button"
                          className="w-full text-right"
                          onClick={() => ordenarCidades("pedidos")}
                        >
                          {t("Pedidos")}
                        </button>
                      </TableHead>
                      <TableHead className="w-[15%] text-right" title={t("Valor dos pedidos")}>
                        {t("Valor")}
                      </TableHead>
                      <TableHead className="w-[14%] text-right" aria-sort={ariaSort("faturado")}>
                        <button
                          type="button"
                          className="w-full text-right"
                          onClick={() => ordenarCidades("faturado")}
                        >
                          {t("Faturado")}
                        </button>
                      </TableHead>
                      <TableHead className="w-[13%] text-right" aria-sort={ariaSort("recebido")}>
                        <button
                          type="button"
                          className="w-full text-right"
                          onClick={() => ordenarCidades("recebido")}
                        >
                          {t("Recebido")}
                        </button>
                      </TableHead>
                      <TableHead
                        className="w-[12%] text-right"
                        aria-sort={ariaSort("participacao")}
                      >
                        <button
                          type="button"
                          className="w-full text-right"
                          title={t("Participação do valor dos pedidos no período")}
                          onClick={() => ordenarCidades("participacao")}
                        >
                          {t("Participação")}
                        </button>
                      </TableHead>
                      <TableHead
                        className="hidden w-[7%] text-right md:table-cell"
                        aria-sort={ariaSort("clientes")}
                      >
                        <button
                          type="button"
                          className="w-full text-right"
                          onClick={() => ordenarCidades("clientes")}
                        >
                          {t("Clientes")}
                        </button>
                      </TableHead>
                      <TableHead className="w-2">
                        <span className="sr-only">{t("Abrir")}</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody className="max-sm:grid max-sm:gap-2">
                    {cidadesParaTabela.map((c) => {
                      const href = hrefDaCidade(c);
                      const rotuloBase = c.semCidade
                        ? t("Abrir pedidos sem cidade")
                        : `${t("Abrir pedidos de")} ${c.cidade}${c.uf ? `/${c.uf}` : ""}`;
                      const chave = chaveDaCidade(c);
                      const homonimo = homonimos.has(c.chave);
                      // `revisar=true` (nome sem resolução, ex.: RIO NEGRO/SC)
                      // tem selo + link. A linha fundida pelo fallback de espaço
                      // (#1355) tem `revisao.variantes` com ufDivergente=false:
                      // mostra o link de revisão com todas as grafias, sem selo.
                      const revisarClientes = temLinkDeRevisao({
                        revisar: c.revisar,
                        revisao: c.revisao,
                        ufDivergente: c.ufDivergente,
                        ufDivergentePeriodo: c.ufDivergentePeriodo,
                      });
                      const seloRevisar = temSeloRevisar({ revisar: c.revisar });
                      const rotulo = homonimo
                        ? `${rotuloBase} (${t("municípios diferentes")})`
                        : rotuloBase;
                      return (
                        <TableRow
                          key={c.chave}
                          data-testid={`cidade-${chave}`}
                          data-cidade={c.cidade}
                          data-uf={c.uf ?? ""}
                          data-homonimo={homonimo ? "true" : undefined}
                          data-revisar={c.revisar ? "true" : undefined}
                          tabIndex={0}
                          aria-label={rotulo}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              abrirCidade(c);
                            }
                          }}
                          className="cursor-pointer hover:bg-muted/40 max-sm:grid max-sm:grid-cols-6 max-sm:gap-x-2 max-sm:gap-y-1 max-sm:rounded-lg max-sm:border max-sm:p-2 sm:table-row"
                          onClick={(e) => {
                            // A linha é atalho; quem navega é o LINK (seta de
                            // foco/teclado), para o Next preservar a URL
                            // canônica — `router.push` reescrevia `%20` como
                            // `+` e quebrava o contrato de drill-down.
                            if ((e.target as HTMLElement).closest("a")) return;
                            const link = e.currentTarget.querySelector<HTMLAnchorElement>("a");
                            if (link) link.click();
                            else abrirCidade(c);
                          }}
                        >
                          <TableCell className="min-w-0 font-medium max-sm:col-span-5 max-sm:border-b max-sm:pb-1">
                            <Link
                              href={href}
                              aria-label={rotulo}
                              className="inline max-w-full rounded-sm underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-hidden"
                              onClick={(e) => e.stopPropagation()}
                              onKeyDown={(e) => {
                                if (e.key === " ") {
                                  e.preventDefault();
                                  abrirCidade(c);
                                }
                              }}
                            >
                              <span className="truncate">
                                {c.semCidade ? t("Sem cidade") : c.cidade}
                              </span>
                            </Link>
                            {homonimo ? (
                              <Badge
                                variant="info"
                                className="ml-1 px-2 py-0 align-middle text-[12px] leading-5"
                                data-testid={`cidade-${chave}-homonimo`}
                                title={t("Mesmo nome em municípios diferentes")}
                              >
                                <Info className="h-3 w-3 shrink-0" aria-hidden />
                                {t("municípios diferentes")}
                              </Badge>
                            ) : null}
                            {/* Marca de cadastro fica INLINE de propósito: a
                                coluna Cidade precisa ler como um texto só
                                ("cidade" ou "cidade aviso") para o drill-down
                                por nome e o contrato de acessibilidade. */}
                            {c.semCidade ? (
                              <span className="text-[12px] font-medium text-warning-fg">
                                {" "}
                                {t("corrija o cadastro")}
                              </span>
                            ) : null}
                            {!c.uf && !c.semCidade ? (
                              <span className="text-[12px] text-muted-foreground">
                                {" "}
                                <Warning
                                  className="mr-1 inline-block h-3 w-3 align-text-bottom"
                                  aria-hidden
                                />
                                <Link
                                  href={`/app/contacts?cidade=${encodeURIComponent(c.cidade)}`}
                                  className="underline underline-offset-2"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  {t("sem UF — corrigir clientes")}
                                </Link>
                              </span>
                            ) : null}
                            {c.ufDivergentePeriodo ? (
                              <span className="text-[12px] font-medium text-warning-fg">
                                {" "}
                                <Warning
                                  className="mr-1 inline-block h-3 w-3 align-text-bottom"
                                  aria-hidden
                                />
                                {t("UF divergente no cadastro")}
                                {cidadeModo !== "dia" && c.revisao
                                  ? ` (${c.revisao.contatos})`
                                  : ""}
                                {" · "}
                                <Link
                                  href={hrefDaCidade(c)}
                                  className="underline underline-offset-2"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  {t("corrigir clientes")}
                                </Link>
                              </span>
                            ) : null}
                            {revisarClientes ? (
                              <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[12px]">
                                {seloRevisar ? (
                                  <>
                                    <Badge
                                      variant="warning"
                                      className="px-2 py-0 text-[12px] leading-5"
                                      data-testid={`cidade-${chave}-revisar`}
                                      title={t(
                                        "Nome da cidade não reconhecido no IBGE; revise o cadastro dos clientes",
                                      )}
                                    >
                                      {t("revisar")}
                                    </Badge>
                                    <span className="sr-only">
                                      {`: ${t("grafia da cidade não reconhecida no IBGE")}`}
                                    </span>
                                  </>
                                ) : null}
                                <Link
                                  href={hrefDeRevisaoDaCidade(c)}
                                  aria-label={`${t("Revisar clientes de")} ${c.cidade}${c.uf ? `/${c.uf}` : ""}`}
                                  className="inline-flex min-h-6 items-center rounded-sm px-1 font-medium text-warning-fg underline underline-offset-2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-hidden"
                                  data-testid={`cidade-${chave}-revisar-link`}
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  {t("revisar clientes")}
                                </Link>
                              </div>
                            ) : null}
                          </TableCell>
                          <TableCell
                            data-testid={`cidade-${chave}-uf`}
                            className="min-w-0 text-right whitespace-nowrap text-muted-foreground max-sm:col-span-1 max-sm:px-1 max-sm:text-[12px] sm:text-left"
                          >
                            {c.semCidade || !c.uf ? (
                              <span className="text-[12px] text-muted-foreground">
                                {t("sem UF")}
                              </span>
                            ) : (
                              <Badge
                                variant="neutral"
                                className="px-2 py-0 text-[12px] leading-5 font-semibold text-text"
                                data-testid={`cidade-${chave}-uf-selo`}
                              >
                                {c.uf}
                              </Badge>
                            )}
                          </TableCell>
                          <TableCell
                            data-testid={`cidade-${chave}-pedidos`}
                            className="min-w-0 text-right tabular-nums max-sm:col-span-2"
                          >
                            <span className="block text-[12px] font-semibold tracking-wide text-muted-foreground uppercase sm:hidden">
                              {t("Pedidos")}
                            </span>
                            {c.pedidosPeriodo}
                          </TableCell>
                          <TableCell
                            data-testid={`cidade-${chave}-valor`}
                            className="min-w-0 text-right tabular-nums max-sm:col-span-2"
                          >
                            <span className="block text-[12px] font-semibold tracking-wide text-muted-foreground uppercase sm:hidden">
                              {t("Valor")}
                            </span>
                            {brl(c.totalPedidosPeriodo)}
                          </TableCell>
                          <TableCell
                            data-testid={`cidade-${chave}-faturado`}
                            className="min-w-0 text-right tabular-nums max-sm:col-span-2"
                          >
                            <span className="block text-[12px] font-semibold tracking-wide text-muted-foreground uppercase sm:hidden">
                              {t("Faturado")}
                            </span>
                            {c.faturadoPeriodo == null ? "—" : brl(c.faturadoPeriodo)}
                          </TableCell>
                          <TableCell
                            data-testid={`cidade-${chave}-recebido`}
                            className="min-w-0 text-right tabular-nums max-sm:col-span-3"
                          >
                            <span className="block text-[12px] font-semibold tracking-wide text-muted-foreground uppercase sm:hidden">
                              {t("Recebido")}
                            </span>
                            {c.recebidoPeriodo == null ? "—" : brl(c.recebidoPeriodo)}
                          </TableCell>
                          <TableCell
                            data-testid={`cidade-${chave}-participacao`}
                            className="min-w-0 text-right tabular-nums max-sm:col-span-3"
                            aria-label={
                              c.participacao == null
                                ? undefined
                                : `${formatarParticipacao(c.participacao)} ${t("de")} ${brl(c.totalPedidosPeriodo)}`
                            }
                          >
                            <span className="block text-[12px] font-semibold tracking-wide text-muted-foreground uppercase sm:hidden">
                              {t("%")}
                            </span>
                            {formatarParticipacao(c.participacao)}
                          </TableCell>
                          <TableCell
                            data-testid={`cidade-${chave}-clientes`}
                            className="hidden text-right tabular-nums md:table-cell"
                          >
                            {c.clientesPeriodo == null ? "—" : c.clientesPeriodo}
                          </TableCell>
                          <TableCell className="hidden text-right text-muted-foreground sm:table-cell">
                            <CaretRight className="ml-auto h-4 w-4" aria-hidden />
                          </TableCell>
                        </TableRow>
                      );
                    })}
                    {cidadesParaTabela.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={9} className="py-6 text-center text-muted-foreground">
                          {cidadeModo === "dia"
                            ? t("Nenhum pedido hoje. Troque para Mês para ver o período.")
                            : t("Nenhum pedido no mês.")}
                        </TableCell>
                      </TableRow>
                    )}
                    {cidadesDoPeriodo.length > 0 ? (
                      <TableRow className="border-t font-semibold max-sm:grid max-sm:grid-cols-6 max-sm:gap-x-2 max-sm:gap-y-1 max-sm:rounded-lg max-sm:border max-sm:p-2">
                        <TableCell className="max-sm:col-span-5 max-sm:border-b max-sm:pb-1">
                          {t("Total")}
                        </TableCell>
                        <TableCell className="max-sm:col-span-1" />
                        <TableCell className="min-w-0 text-right tabular-nums max-sm:col-span-2">
                          <span className="block text-[12px] font-semibold tracking-wide text-muted-foreground uppercase sm:hidden">
                            {t("Pedidos")}
                          </span>
                          {totalPedidosQtdPeriodo}
                        </TableCell>
                        <TableCell className="min-w-0 text-right tabular-nums max-sm:col-span-2">
                          <span className="block text-[12px] font-semibold tracking-wide text-muted-foreground uppercase sm:hidden">
                            {t("Valor")}
                          </span>
                          {brl(totalPedidosPeriodo)}
                        </TableCell>
                        <TableCell className="min-w-0 text-right tabular-nums max-sm:col-span-2">
                          <span className="block text-[12px] font-semibold tracking-wide text-muted-foreground uppercase sm:hidden">
                            {t("Faturado")}
                          </span>
                          {totalFaturadoPeriodo == null ? "—" : brl(totalFaturadoPeriodo)}
                        </TableCell>
                        <TableCell className="min-w-0 text-right tabular-nums max-sm:col-span-3">
                          <span className="block text-[12px] font-semibold tracking-wide text-muted-foreground uppercase sm:hidden">
                            {t("Recebido")}
                          </span>
                          {totalRecebidoPeriodo == null ? "—" : brl(totalRecebidoPeriodo)}
                        </TableCell>
                        <TableCell className="min-w-0 text-right tabular-nums max-sm:col-span-3">
                          <span className="block text-[12px] font-semibold tracking-wide text-muted-foreground uppercase sm:hidden">
                            {t("%")}
                          </span>
                          {totalPedidosPeriodo > 0 ? "100,0%" : "—"}
                        </TableCell>
                        <TableCell className="hidden text-right tabular-nums md:table-cell">
                          {totalClientesPeriodo}
                        </TableCell>
                        <TableCell className="hidden sm:table-cell" />
                      </TableRow>
                    ) : null}
                  </TableBody>
                </Table>
              </div>

              {verTodasCidades || !temTopN || semCidade ? null : cidadesRanqueadas.length > 10 ? (
                <p className="mt-1 text-[12px] text-muted-foreground">
                  {`10 ${t("de")} ${cidadesRanqueadas.length} ${t("cidades")}`}
                </p>
              ) : null}

              <div className="mt-3 border-t pt-2 text-[12px] leading-relaxed text-muted-foreground">
                <div className="hidden flex-wrap gap-x-3 gap-y-1 sm:flex">
                  <span>
                    <b className="font-medium text-text">{t("Pedidos")}:</b>{" "}
                    {t("pedidos do período.")}
                  </span>
                  <span>
                    <b className="font-medium text-text">{t("Faturado")}:</b>{" "}
                    {t("soma dos pedidos.")}
                  </span>
                  <span>
                    <b className="font-medium text-text">{t("Recebido")}:</b>{" "}
                    {t("pagamentos dos títulos ligados a estes pedidos.")}
                  </span>
                  <span>
                    <b className="font-medium text-text">{t("Participação")}:</b>{" "}
                    {t("do valor dos pedidos no período.")}
                  </span>
                </div>
                <details className="sm:hidden">
                  <summary className="cursor-pointer font-medium text-text">
                    {t("Como calculamos")}
                  </summary>
                  <p className="mt-1">
                    {t(
                      "Pedidos do período; Faturado = soma dos pedidos; Recebido = pagamentos dos títulos ligados a estes pedidos; Participação = do valor dos pedidos no período.",
                    )}
                  </p>
                </details>
                <p className="mt-1">
                  {(dados.cidadesTitulosSemPedido ?? dados.titulosSemPedidoQtd != null)
                    ? `${dados.cidadesTitulosSemPedido?.qtd ?? dados.titulosSemPedidoQtd ?? 0} ${t("títulos sem pedido fora do recorte")} (${brl(dados.cidadesTitulosSemPedido?.cents ?? dados.titulosSemPedidoCents ?? 0)}).`
                    : t("Títulos sem pedido não entram neste recorte.")}
                </p>
              </div>

              {dados.cidadesCortado ? (
                <p className="mt-2 text-xs text-warning-fg" role="status">
                  {t("A consulta atingiu 20.000 pedidos: o total por cidade está incompleto.")}
                </p>
              ) : null}
            </>
          )}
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
            <DialogTitle>{t("Indicador pelo catálogo")}</DialogTitle>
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
            placeholder={t(
              "Exemplo: apresentar o desempenho de vendas por estado, nos últimos 3 meses.",
            )}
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
              {t(
                "Nesta versão o painel vale só para esta sessão. Salvar no servidor é um próximo passo.",
              )}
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
              {t(
                "Nesta versão o painel vale só para esta sessão; ainda não há gravação no servidor.",
              )}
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
