"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { nexusToast as toast } from "@/components/nexus-ui/feedback/nexus-toast";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { EmptyFilterResults, EmptyState } from "@/components/empty";
import { RecorteDaLista } from "@/components/fiscal/RecorteDaLista";
import { NexusPageHeader } from "@/components/nexus-ui/layout/NexusPageHeader";
import {
  FilterActions,
  FilterChips,
  FilterNumber,
  SavedFilters,
  type ActiveChip,
} from "@/components/filters/FilterBar";
import { useConfirmar } from "@/components/nexus-ui/forms/ConfirmacaoProvider";
import { useT } from "@/hooks/i18n/useT";
import { partirDoDia } from "@/lib/pedidos/partir-do-dia";
import { useDebouncedCallback } from "@/hooks/useDebouncedCallback";
import { Button } from "@/components/ui/button";
import { NumeroDoPedido, rotuloNumeroDoPedido } from "@/components/pedidos/numero-do-pedido";
import { Card } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableCaption,
} from "@/components/ui/table";
import {
  ArrowsClockwise,
  CaretDown,
  Funnel,
  MagnifyingGlass,
  Plus,
  Printer,
  Receipt,
  Warning,
} from "@/lib/ui/icons";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { apiClient } from "@/lib/api/client";
import { ehOrcamento } from "@/lib/comercial/eh-orcamento";
import { paraCSV } from "@/lib/comercial/relatorios";
import { comoMoeda, numeroDoPedido } from "@/lib/format/moeda";
import { idsDoLote } from "@/lib/comercial/ids-do-lote";
import { chaveDoDia } from "@/lib/tempo/dia";
import { FUSO_PADRAO } from "@/lib/tempo/fusos";
import { cn } from "@/lib/utils";

import { FiltroPorPeriodo, hojeEmChave } from "./_periodo";
import {
  badgeDaOrigem,
  ROTULO_DO_STATUS,
  STATUS_DO_PEDIDO,
  type PedidoComercial,
  type StatusDoPedido,
} from "@/lib/schemas/pedidos";

import { PillDoStatus, SeloMercos } from "./_pills";

interface Textos {
  titulo: string;
  subtitulo: string;
  vazio: string;
  vazioDica: string;
  novo: string;
  relatorios: string;
  todosStatus: string;
  todasOrigens: string;
  verPdf: string;
  baixarPdf: string;
  buscar: string;
  condicao: string;
  valorMin: string;
  valorMax: string;
  meus: string;
  salvarFiltro: string;
  nomeFiltro: string;
  statusLabel: string;
  avancados: string;
  limpar: string;
  salvos: string;
  excluir: string;
  tabela: string;
  quadro: string;
  cartoes: string;
  selecionarTodos: string;
  avancarSelecionados: string;
  aprovarSelecionados: string;
  cancelarSelecionados: string;
  excluirSelecionados: string;
  exportar: string;
  imprimirSelecionados: string;
  duplicar: string;
  historico: string;
  avancar: string;
  cancelar: string;
  verDetalhe: string;
}

interface Filtros {
  status: string;
  origem: string;
  busca: string;
  condicao: string;
  valorMin: string;
  valorMax: string;
  meus: boolean;
  /** Drill-down via URL (dashboard): janela e vendedor, sem UI própria. */
  de: string;
  ate: string;
  vendedorId: string;
  /** Drill-down do widget de cidades: cidade/UF do cadastro do contato. */
  cidade: string;
  uf: string;
  /** Balde "Sem cidade": pedido sem contato ou contato sem cidade. */
  semCidade: boolean;
}

/** Filtros que a página aceita via URL. */
export interface FiltrosIniciais {
  status: string;
  origem: string;
  vendedor: string;
  de: string;
  ate: string;
  cidade: string;
  uf: string;
  semCidade: boolean;
}

const FILTROS_VAZIOS: Filtros = {
  status: "",
  origem: "",
  busca: "",
  condicao: "",
  valorMin: "",
  valorMax: "",
  meus: false,
  de: "",
  ate: "",
  vendedorId: "",
  cidade: "",
  uf: "",
  semCidade: false,
};

const ROTULO_DA_ORIGEM: Record<string, string> = {
  ia: "IA",
  vendedor: "Vendedor",
  whatsapp: "WhatsApp",
  b2b: "B2B",
};

function temAvancado(f: Filtros): boolean {
  return Boolean(f.condicao.trim() || f.valorMin || f.valorMax || f.meus);
}

function contaAvancados(f: Filtros): number {
  return [f.condicao.trim(), f.valorMin, f.valorMax, f.meus ? "x" : ""].filter(Boolean).length;
}

const PROXIMO_STATUS: Partial<Record<StatusDoPedido, StatusDoPedido>> = {
  rascunho: "aprovado",
  em_analise: "aprovado",
  aprovado: "faturado",
  // `concluido` NÃO avança pela lista: sair de "Em aberto" é entrar numa
  // carga. Um PATCH direto para `expedido` gravaria um estado falso, sem
  // carga nenhuma; o caminho é o link "Incluir na expedição".
  faturado: "expedido",
  expedido: "entregue",
};

const FINALIZADOS: StatusDoPedido[] = ["entregue", "cancelado"];

/**
 * TEM SINAL? — a pergunta que faltava na lista de Pedidos.
 *
 * Medido em 17/11/2026 (`offline-e-erro.mjs`, service worker ativo): contatos,
 * inbox e financeiro abrem offline com "Algo deu errado … Tentar novamente".
 * Pedidos abria a casca e deixava a lista vazia em silêncio — a tela de onde
 * sai a operação do dia (F-28).
 *
 * `useSyncExternalStore` em vez de estado no `useEffect`: o servidor renderiza
 * com "online" e o cliente corrige na hidratação, sem mismatch; os eventos
 * `online`/`offline` do navegador são a fonte, e a volta da rede revalida.
 */
function assinarRede(aoMudar: () => void): () => void {
  window.addEventListener("online", aoMudar);
  window.addEventListener("offline", aoMudar);
  return () => {
    window.removeEventListener("online", aoMudar);
    window.removeEventListener("offline", aoMudar);
  };
}

function lerRede(): boolean {
  return typeof navigator === "undefined" ? true : navigator.onLine !== false;
}

function TimelineDoPedido({ id }: { id: string }) {
  const tagIdioma = useTagDeIdioma();
  const [linhas, setLinhas] = React.useState<{ acao: string; por: string; em: string }[] | null>(
    null,
  );
  React.useEffect(() => {
    let vivo = true;
    apiClient
      .get<{ data: { acao: string; por: string; em: string }[] }>(
        `/api/v1/commercial-orders/${id}/timeline`,
      )
      .then((l) => {
        if (vivo) setLinhas(l.data ?? []);
      })
      .catch((e) => {
        if (vivo) showApiError(e);
      });
    return () => {
      vivo = false;
    };
  }, [id]);
  if (linhas === null) return <p className="text-xs text-muted-foreground">…</p>;
  if (linhas.length === 0) return <p className="text-xs text-muted-foreground">—</p>;
  return (
    <ul className="space-y-1 text-xs">
      {linhas.map((l, i) => (
        <li key={i} className="flex gap-2">
          <span className="font-medium">{l.acao}</span>
          <span className="text-muted-foreground">
            {l.por} · {new Date(l.em).toLocaleString(tagIdioma)}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * A CAIXA DE SELEÇÃO COM ALVO DE 24 px.
 *
 * O `<input type="checkbox">` nativo mede ~13 px. O rótulo ao redor é o alvo
 * real (24 × 24, o piso do WCAG 2.2 AA para web); a caixa continua pequena
 * para não engordar a linha. O estado `indeterminate` é do DOM, não do React —
 * por isso o ref: sem ele o grupo do dia nunca diz "alguns marcados".
 */
function CaixaDeSelecao({
  marcada,
  parcial = false,
  aoMudar,
  rotulo,
  className,
}: {
  marcada: boolean;
  parcial?: boolean;
  aoMudar: () => void;
  rotulo: string;
  className?: string;
}) {
  const ref = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => {
    if (ref.current) ref.current.indeterminate = parcial;
  }, [parcial]);
  return (
    <label
      className={cn(
        "-ml-1.5 grid h-6 w-6 shrink-0 cursor-pointer place-items-center rounded-md hover:bg-muted/60",
        className,
      )}
    >
      <input
        ref={ref}
        type="checkbox"
        checked={marcada}
        onChange={aoMudar}
        aria-label={rotulo}
        className="h-4 w-4 accent-accent"
      />
    </label>
  );
}

export function PedidosClient({
  vendedorNome = "",
  inicial,
  iniciais,
  erroInicial = false,
  totalNoPeriodo = null,
  podeCriar,
  podeExcluir,
  podeImportar = false,
  meuId,
  vendedores = [],
  textos,
}: {
  inicial: PedidoComercial[];
  iniciais: FiltrosIniciais;
  /** A consulta do servidor falhou: a lista vazia não é "não há pedidos". */
  erroInicial?: boolean;
  /**
   * Quantos pedidos existem no período (mesmos filtros), para o aviso de recorte.
   *
   * A lista carrega no máximo 200. Sem este número, o 201º pedido simplesmente
   * não existe para quem olha a tela — e não há como saber se a lista acabou ou
   * se foi cortada. `null` = não medido (não mostra o aviso).
   */
  totalNoPeriodo?: number | null;
  /**
   * Nome de quem o drill-down `?vendedor=<id>` está apontando.
   *
   * Vem do servidor e NÃO é derivado dos pedidos carregados: a lista já chega
   * filtrada por esse vendedor, e quando o filtro acha zero pedidos não há
   * linha de onde tirar o nome — que é quando o rótulo voltaria a ser
   * `a1b2c3d4`. Ver o comentário em `page.tsx`.
   */
  vendedorNome?: string;
  podeCriar: boolean;
  podeExcluir: boolean;
  podeImportar?: boolean;
  meuId: string;
  /**
   * Vendedores da organização — a lista do filtro. `mercos: true` marca quem
   * EMITIU pelo Mercos sem usuário no CRM: o UUID fica nulo no pedido e o NOME
   * sobrevive em `vendedor_nome`, então a chave deste filtro é o nome do vendedor
   * (`user_id` duplica `nome` no caso externo), não o uuid.
   */
  vendedores?: Array<{ user_id: string; nome: string; mercos?: boolean }>;
  textos: Textos;
}) {
  const t = useT();
  const confirmar = useConfirmar();
  const tagIdioma = useTagDeIdioma();
  const router = useRouter();
  const online = React.useSyncExternalStore(assinarRede, lerRede, () => true);
  const redeAnterior = React.useRef(online);
  // Quando a rede volta, a lista é revalidada sozinha: o banner some e o dado
  // que ficou velho no cache do service worker é substituído.
  React.useEffect(() => {
    if (online && !redeAnterior.current) router.refresh();
    redeAnterior.current = online;
  }, [online, router]);
  const [pedidos, setPedidos] = React.useState(inicial);
  const [importandoMercos, setImportandoMercos] = React.useState(false);
  const filtrosIniciais = React.useMemo<Filtros>(
    () => ({
      ...FILTROS_VAZIOS,
      status: iniciais.status,
      origem: iniciais.origem,
      vendedorId: iniciais.vendedor,
      de: iniciais.de,
      ate: iniciais.ate,
      cidade: iniciais.cidade,
      uf: iniciais.uf,
      semCidade: iniciais.semCidade,
    }),
    [iniciais],
  );
  const [filtros, setFiltros] = React.useState<Filtros>(filtrosIniciais);
  /**
   * Como chamar o vendedor nos rótulos.
   *
   * Nome quando o servidor resolveu; os 8 primeiros do UUID só quando não
   * resolveu (usuário fora da equipe, ou filtro guardado antigo). Não há
   * terceira opção de despejar o UUID inteiro — 36 caracteres num rótulo de
   * filtro não é informação para quem opera.
   */
  const vendedorDaSelecao = React.useMemo(
    () => vendedores.find((v) => v.user_id === filtros.vendedorId) ?? null,
    [vendedores, filtros.vendedorId],
  );
  const rotuloDoVendedor = React.useMemo(() => {
    if (filtros.meus) return "";
    const vendedor = vendedorDaSelecao;
    // Vendedor do Mercos: o nome cru do canal é o rótulo ("VENDEDOR JB"), não o
    // UUID — quem não tem usuário no CRM nunca resolve nome pelo service role.
    if (vendedor?.mercos) return vendedor.nome;
    // Membro: o roster já tem o nome; o id curto é só o piso quando ele não veio.
    return (
      vendedor?.nome || vendedorNome || (filtros.vendedorId ? filtros.vendedorId.slice(0, 8) : "")
    );
  }, [filtros.meus, filtros.vendedorId, vendedorDaSelecao, vendedorNome]);
  const [carregando, setCarregando] = React.useState(false);
  const [visao, setVisao] = React.useState<"tabela" | "quadro" | "cartoes">("cartoes");
  const [selecionados, setSelecionados] = React.useState<string[]>([]);
  const [imprimindoDia, setImprimindoDia] = React.useState(false);
  const [expandido, setExpandido] = React.useState<string | null>(null);
  // Os filtros salvos vêm do `localStorage`, que não existe no servidor. Ler no
  // inicializador do `useState` fazia o HTML do SSR (sem filtro nenhum)
  // discordar do primeiro render do cliente (com os filtros) — erro #418. Depois
  // da hidratação é uma atualização de estado comum, sem mismatch.
  const [filtrosSalvos, setFiltrosSalvos] = React.useState<Record<string, Filtros>>({});
  React.useEffect(() => {
    try {
      const cru = window.localStorage.getItem("pedidos-filtros-salvos");
      if (!cru) return;
      const parsed = JSON.parse(cru) as Record<string, Partial<Filtros>>;
      // Salvos antigos não têm de/ate/vendedorId — completa com o vazio.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setFiltrosSalvos(
        Object.fromEntries(
          Object.entries(parsed).map(([k, v]) => [k, { ...FILTROS_VAZIOS, ...v }]),
        ),
      );
    } catch {
      // Cortesia, nunca erro.
    }
  }, []);
  const [avancadosAbertos, setAvancadosAbertos] = React.useState(() =>
    temAvancado(filtrosIniciais),
  );

  function gravarSalvos(prox: Record<string, Filtros>) {
    setFiltrosSalvos(prox);
    try {
      window.localStorage.setItem("pedidos-filtros-salvos", JSON.stringify(prox));
    } catch {
      // Cortesia, nunca erro.
    }
  }

  async function recarregar(f: Filtros) {
    setCarregando(true);
    try {
      const qs = new URLSearchParams();
      if (f.status) qs.set("status", f.status);
      if (f.origem) qs.set("origem", f.origem);
      if (f.busca.trim()) qs.set("busca", f.busca.trim());
      if (f.condicao.trim()) qs.set("condicao", f.condicao.trim());
      if (f.valorMin) qs.set("valor_min", f.valorMin);
      if (f.valorMax) qs.set("valor_max", f.valorMax);
      if (f.meus) qs.set("vendedor_user_id", meuId);
      const vendedor = vendedores.find((v) => v.user_id === f.vendedorId);
      if (vendedor?.mercos) qs.set("vendedor_nome", vendedor.nome);
      else if (f.vendedorId) qs.set("vendedor_user_id", f.vendedorId);
      if (f.de) qs.set("de", f.de);
      if (f.ate) qs.set("ate", f.ate);
      if (f.semCidade) qs.set("sem_cidade", "1");
      if (f.cidade) qs.set("cidade", f.cidade);
      if (f.uf) qs.set("uf", f.uf);
      const corpo = await apiClient.get<{ data: unknown }>(
        `/api/v1/commercial-orders${qs.toString() ? `?${qs}` : ""}`,
      );
      const dados = (corpo as { data?: unknown } | null)?.data;
      setPedidos(Array.isArray(dados) ? dados : []);
      setSelecionados([]);
    } catch (e) {
      showApiError(e);
    } finally {
      setCarregando(false);
    }
  }

  // A busca no servidor espera 350ms parada: digitar não dispara request por
  // tecla. O campo reflete na hora; só o fetch é debounced.
  const recarregarDevagar = useDebouncedCallback((f: Filtros) => void recarregar(f), 350);

  function mudar(patch: Partial<Filtros>, devagar = false) {
    const f = { ...filtros, ...patch };
    setFiltros(f);
    if (devagar) recarregarDevagar(f);
    else void recarregar(f);
  }

  function limparFiltros() {
    setFiltros(FILTROS_VAZIOS);
    setAvancadosAbertos(false);
    void recarregar(FILTROS_VAZIOS);
  }

  function aplicarSalvo(f: Filtros) {
    const completo = { ...FILTROS_VAZIOS, ...f };
    setFiltros(completo);
    setAvancadosAbertos(temAvancado(completo));
    void recarregar(completo);
  }

  const chips: ActiveChip[] = [];
  if (filtros.busca.trim()) {
    chips.push({
      key: "busca",
      label: filtros.busca.trim(),
      onRemove: () => mudar({ busca: "" }, true),
    });
  }
  if (filtros.status) {
    chips.push({
      key: "status",
      label: `${textos.statusLabel}: ${ROTULO_DO_STATUS[filtros.status as StatusDoPedido] ?? filtros.status}`,
      onRemove: () => mudar({ status: "" }),
    });
  }
  if (filtros.origem) {
    chips.push({
      key: "origem",
      label: `${t("Origem")}: ${ROTULO_DA_ORIGEM[filtros.origem] ?? filtros.origem}`,
      onRemove: () => mudar({ origem: "" }),
    });
  }
  if (filtros.condicao.trim()) {
    chips.push({
      key: "condicao",
      label: `${textos.condicao}: ${filtros.condicao.trim()}`,
      onRemove: () => mudar({ condicao: "" }),
    });
  }
  if (filtros.valorMin) {
    chips.push({
      key: "valorMin",
      label: `${textos.valorMin}: ${filtros.valorMin}`,
      onRemove: () => mudar({ valorMin: "" }),
    });
  }
  if (filtros.valorMax) {
    chips.push({
      key: "valorMax",
      label: `${textos.valorMax}: ${filtros.valorMax}`,
      onRemove: () => mudar({ valorMax: "" }),
    });
  }
  if (filtros.meus) {
    chips.push({ key: "meus", label: textos.meus, onRemove: () => mudar({ meus: false }) });
  }
  if (filtros.vendedorId) {
    chips.push({
      key: "vendedor",
      label: `${t("Vendedor")}: ${rotuloDoVendedor}`,
      onRemove: () => mudar({ vendedorId: "" }),
    });
  }
  if (filtros.semCidade) {
    chips.push({
      key: "sem-cidade",
      label: t("Sem cidade"),
      onRemove: () => mudar({ semCidade: false }),
    });
  }
  if (filtros.cidade) {
    chips.push({
      key: "cidade",
      label: `${t("Cidade")}: ${filtros.cidade}${filtros.uf ? `/${filtros.uf}` : ""}`,
      onRemove: () => mudar({ cidade: "", uf: "" }),
    });
  }
  if (filtros.de || filtros.ate) {
    const rotulo = `${(filtros.de || "…").slice(0, 10)} – ${(filtros.ate || "…").slice(0, 10)}`;
    chips.push({ key: "periodo", label: rotulo, onRemove: () => mudar({ de: "", ate: "" }) });
  }

  function alternar(id: string) {
    setSelecionados((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  }

  /**
   * SELECIONAR O DIA INTEIRO. A visão de tabela já tinha "selecionar todos";
   * a de cartões não — conferir os 32 pedidos de um dia exigia 32 cliques.
   * Marca/desmarca só o grupo visível, que é o alcance que o título do dia
   * anuncia.
   */
  function alternarDia(itens: PedidoComercial[]) {
    const ids = itens.map((p) => p.id);
    setSelecionados((s) => {
      const todos = ids.every((id) => s.includes(id));
      if (todos) return s.filter((id) => !ids.includes(id));
      return [...new Set([...s, ...ids])];
    });
  }

  async function mudarStatus(id: string, status: StatusDoPedido) {
    try {
      await apiClient.patch(`/api/v1/commercial-orders/${id}`, { status });
      await recarregar(filtros);
    } catch (e) {
      showApiError(e);
    }
  }

  async function duplicar(id: string) {
    try {
      const corpo = await apiClient.post<{ data: { numero: number } | null }>(
        `/api/v1/commercial-orders/${id}/duplicar`,
        {},
      );
      const novo = corpo?.data;
      if (!novo) throw new Error(t("O servidor não devolveu o pedido duplicado."));
      toast.success(`${t("Duplicado como")} ${numeroDoPedido(novo.numero)}`);
      await recarregar(filtros);
    } catch (e) {
      showApiError(e);
    }
  }

  async function aprovarEmMassa() {
    const alvos = pedidos.filter((p) => selecionados.includes(p.id) && p.status === "em_analise");
    let ok = 0;
    for (const p of alvos) {
      try {
        await apiClient.patch(`/api/v1/commercial-orders/${p.id}`, { status: "aprovado" });
        ok++;
      } catch (e) {
        showApiError(e);
      }
    }
    toast.success(t(`${ok} de ${alvos.length} aprovados`));
    await recarregar(filtros);
  }

  async function avancarEmMassa() {
    const daSelecao = pedidos.filter((p) => selecionados.includes(p.id));
    // "Em aberto" não avança por status: o caminho dele é entrar numa carga.
    // Contamos os ignorados para o toast dizer o que fazer com eles, em vez de
    // somá-los como avançados.
    const paraExpedicao = daSelecao.filter((p) => p.status === "concluido").length;
    const alvos = daSelecao.filter(
      (p) =>
        PROXIMO_STATUS[p.status as StatusDoPedido] &&
        !(FINALIZADOS as string[]).includes(p.status),
    );
    const paraExpedicaoTexto =
      paraExpedicao === 1
        ? t("1 irá para a expedição — pedido em aberto não avança por aqui.")
        : t(`${paraExpedicao} irão para a expedição — pedido em aberto não avança por aqui.`);
    if (alvos.length === 0) {
      if (paraExpedicao > 0) {
        toast.info(paraExpedicaoTexto);
      } else {
        toast.info(t("Nenhum dos selecionados pode avançar."));
      }
      return;
    }
    let ok = 0;
    for (const p of alvos) {
      try {
        await apiClient.patch(`/api/v1/commercial-orders/${p.id}`, {
          status: PROXIMO_STATUS[p.status as StatusDoPedido],
        });
        ok++;
      } catch (e) {
        showApiError(e);
      }
    }
    toast.success(
      paraExpedicao > 0
        ? t(
            `${ok} de ${alvos.length} avançados · ${
              paraExpedicao === 1 ? "1 irá para a expedição" : `${paraExpedicao} irão para a expedição`
            }`,
          )
        : t(`${ok} de ${alvos.length} avançados`),
    );
    await recarregar(filtros);
  }

  async function cancelarEmMassa() {
    const alvos = pedidos.filter(
      (p) => selecionados.includes(p.id) && !(FINALIZADOS as string[]).includes(p.status),
    );
    if (alvos.length === 0) {
      toast.info(t("Nenhum dos selecionados pode ser cancelado."));
      return;
    }
    // Cancelar é terminal e mexe em estoque: o servidor devolve o que a venda
    // baixou, e pedido com nota ativa é recusado. Sem esta confirmação, um
    // clique na barra de massa cancelava N pedidos sem o operador ver o efeito.
    const confirmado = await confirmar({
      title: t(`Cancelar ${alvos.length} pedido(s)?`),
      description: t(
        "O cancelamento é definitivo e não há como reverter o status. O estoque baixado por estes pedidos volta; pedido com nota ativa é recusado e fica como está.",
      ),
      confirmLabel: t("Cancelar pedidos"),
      cancelLabel: t("Voltar"),
    });
    if (!confirmado) return;

    let ok = 0;
    for (const p of alvos) {
      try {
        await apiClient.patch(`/api/v1/commercial-orders/${p.id}`, { status: "cancelado" });
        ok++;
      } catch (e) {
        showApiError(e);
      }
    }
    toast.success(t(`${ok} de ${alvos.length} cancelados`));
    await recarregar(filtros);
  }

  async function excluirEmMassa() {
    const alvos = pedidos.filter((p) => selecionados.includes(p.id));
    const confirmado = await confirmar({
      title: t(
        `Excluir ${alvos.length} pedido(s)? Estoque baixado volta. Com NF ou em carga, o pedido é pulado com aviso.`,
      ),
      confirmLabel: t("Excluir"),
    });
    if (!confirmado) {
      return;
    }
    let ok = 0;
    for (const p of alvos) {
      try {
        await apiClient.delete(`/api/v1/commercial-orders/${p.id}`);
        ok++;
      } catch (e) {
        showApiError(e);
      }
    }
    toast.success(t(`${ok} de ${alvos.length} excluídos`));
    await recarregar(filtros);
  }

  /**
   * O botão do Mercos só ENFILEIRA. O scrape roda no worker dedicado; aqui a
   * tela acompanha a linha da fila e mostra o resultado. Se já existe uma
   * execução em curso (outra aba, o cron das 17h), o servidor devolve a mesma
   * linha em vez de abrir uma segunda — e a tela continua de onde ela está.
   */
  async function importarMercos() {
    const confirmado = await confirmar({
      title: t("Importar pedidos do Mercos agora?"),
      // A cópia dizia "nenhum pedido existente é sobrescrito" — e a 0297
      // tornou isso FALSO: o pedido já importado é atualizado quando mudou lá.
      // Texto de confirmação que promete o contrário do que o botão faz não é
      // detalhe: é o operador autorizando uma escrita que ele acha que não
      // acontece.
      description: t(
        "O worker entra no Mercos, cria os pedidos novos e revisa os pedidos recentes ainda em aberto. Cliente, endereço e itens de um pedido já importado são atualizados quando mudaram lá — e a carga dele é marcada para reconferir. Pedido com nota emitida, entregue ou cancelado não é reescrito.",
      ),
      confirmLabel: t("Importar pedidos Mercos"),
    });
    if (!confirmado) return;

    setImportandoMercos(true);
    try {
      const inicio = await apiClient.post<{
        data: {
          execucao: { id: string; status: string } | null;
          jaEstavaRodando: boolean;
          pausado?: boolean;
          motivo?: string;
        };
      }>("/api/v1/commercial-orders/importar-mercos", {});
      if (inicio.data.pausado) {
        toast.info(t(inicio.data.motivo ?? "Mercos pausado por decisão do dono"));
        return;
      }
      const execucaoId = inicio.data.execucao!.id;
      if (inicio.data.jaEstavaRodando) {
        toast.info(t("Já existe uma importação em curso; acompanhando ela."));
      } else {
        toast.success(t("Importação enfileirada. O worker está entrando no Mercos."));
      }

      // O scrape tem espera de 3–4s por pedido; 5 minutos cobre o caso normal
      // e não deixa a tela presa para sempre se o worker morrer (o banco marca
      // a execução como erro depois de 45 min; aqui só paramos de esperar).
      const limite = Date.now() + 5 * 60_000;
      let ultima: {
        status: string;
        orders_new: number;
        orders_skipped: number;
        /** 0297: pedidos já importados que o Mercos mudou e a revisão aplicou. */
        orders_updated: number;
        items_new: number;
        customers_new: number;
        errors: unknown[];
      } | null = null;
      while (Date.now() < limite) {
        await new Promise((r) => setTimeout(r, 2500));
        const corpo = await apiClient.get<{
          data: {
            execucao: {
              status: string;
              orders_new: number;
              orders_skipped: number;
              orders_updated: number;
              items_new: number;
              customers_new: number;
              errors: unknown[];
            } | null;
          };
        }>(`/api/v1/commercial-orders/importar-mercos?id=${encodeURIComponent(execucaoId)}`);
        ultima = corpo.data.execucao;
        if (!ultima) break;
        if (["success", "partial", "error"].includes(ultima.status)) break;
      }

      if (!ultima) {
        toast.info(t("A importação continua no worker. Atualize a lista em instantes."));
      } else if (ultima.status === "success") {
        const atualizados = ultima.orders_updated ?? 0;
        toast.success(
          atualizados > 0
            ? t(
                `${ultima.orders_new} pedido(s) novo(s), ${ultima.items_new} item(ns), ${ultima.customers_new} cliente(s) novo(s). ${atualizados} pedido(s) já existente(s) foram atualizados pelo Mercos — confira a expedição.`,
              )
            : t(
                `${ultima.orders_new} pedido(s) novo(s), ${ultima.items_new} item(ns), ${ultima.customers_new} cliente(s) novo(s).`,
              ),
        );
      } else if (ultima.status === "partial") {
        toast.warning(
          t(
            `${ultima.orders_new} pedido(s) entraram, mas ${ultima.errors.length} falha(s) ficaram para conferir.`,
          ),
        );
      } else if (ultima.status === "error") {
        toast.error(t("A importação falhou. Veja o histórico da execução no log do worker."));
      } else {
        toast.info(t("A importação ainda está rodando. Atualize a lista em instantes."));
      }
      await recarregar(filtros);
      router.refresh();
    } catch (e) {
      showApiError(e);
    } finally {
      setImportandoMercos(false);
    }
  }

  function exportar() {
    const alvo = pedidos.filter((p) => selecionados.length === 0 || selecionados.includes(p.id));
    const blob = new Blob(
      [
        "\uFEFF" +
          paraCSV(
            ["Número", "Cliente", "Data", "Total (R$)", "Status", "Origem"],
            alvo.map((p) => [
              numeroDoPedido(p.numero),
              p.cliente_nome,
              new Date(p.created_at).toLocaleDateString(tagIdioma),
              (p.total_cents / 100).toLocaleString(tagIdioma, { minimumFractionDigits: 2 }),
              ROTULO_DO_STATUS[p.status as StatusDoPedido] ?? p.status,
              p.origem,
            ]),
          ),
      ],
      { type: "text/csv;charset=utf-8" },
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "pedidos.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  // O que o botão de imprimir realmente leva. O teto vem de `idsDoLote` /
  // `MAXIMO_PEDIDOS_NO_LOTE` — a MESMA regra que a página de impressão e a rota
  // de PDF aplicam, importada de lá em vez de repetida como um `50` solto.
  // Repetir o número é como as duas pontas divergem: um dia o teto sobe para 60
  // e a tela continua mandando 50, sem erro nenhum.
  const idsDoLoteImpresso = React.useMemo(
    () => (selecionados.length > 0 ? selecionados : idsDoLote(pedidos.map((x) => x.id).join(","))),
    [selecionados, pedidos],
  );

  /**
   * Imprime TODOS os pedidos do dia, num clique só.
   *
   * O botão "Imprimir pedidos" imprime o que a lista mostra (seleção ou os
   * 50 primeiros do filtro). Este zera o filtro para o dia e busca os ids
   * direto na API — porque a lista na tela pode estar paginada ou filtrada,
   * e o "todos do dia" não pode depender do que por acaso está visível.
   *
   * Dia = `YYYY-MM-DD` local, o mesmo dos atalhos e do agrupamento "Hoje".
   *
   * Orçamento (`rascunho`/`em_analise`) NÃO entra: "Imprimir o dia" é dos
   * pedidos. A API devolve todos os status do dia; o filtro e a contagem do
   * aviso de teto são feitos sobre os pedidos que de fato vão para o papel.
   */
  async function imprimirODia(): Promise<void> {
    const hoje = hojeEmChave();
    setImprimindoDia(true);
    try {
      const qs = new URLSearchParams({ de: hoje, ate: hoje });
      const corpo = await apiClient.get<{ data: unknown }>(
        `/api/v1/commercial-orders?${qs.toString()}`,
      );
      const dados = (corpo as { data?: unknown } | null)?.data;
      const lista = Array.isArray(dados)
        ? (dados as { id: string; status?: string | null }[])
        : [];
      const doDia = lista.filter((x) => !ehOrcamento(x.status));
      if (doDia.length === 0) {
        toast.info(
          lista.length > 0
            ? t("O dia tem apenas orçamentos; nenhum pedido para imprimir.")
            : t("Nenhum pedido hoje."),
        );
        return;
      }
      // A tela passa a mostrar o dia impresso — o que sai no papel é o que
      // fica na tela, sem surpresa.
      mudar({ ...FILTROS_VAZIOS, de: hoje, ate: hoje });
      const ids = idsDoLote(doDia.map((x) => x.id).join(","));
      if (ids.length < doDia.length) {
        toast.warning(
          t("O dia tem {total} pedidos; o impresso leva os 50 mais recentes.").replace(
            "{total}",
            String(doDia.length),
          ),
        );
      }
      router.push(`/app/pedidos/imprimir?ids=${ids.join(",")}`);
    } catch (e) {
      showApiError(e);
    } finally {
      setImprimindoDia(false);
    }
  }

  const porStatus = React.useMemo(() => {
    const mapa = new Map<StatusDoPedido, PedidoComercial[]>();
    for (const s of STATUS_DO_PEDIDO) mapa.set(s, []);
    for (const p of pedidos) {
      const lista = mapa.get(p.status as StatusDoPedido) ?? [];
      lista.push(p);
      mapa.set(p.status as StatusDoPedido, lista);
    }
    return mapa;
  }, [pedidos]);

  /** Cartões agrupados por dia, como no Mercos (ONTEM, SEXTA-FEIRA, 04/09…). */
  const porDia = React.useMemo(() => {
    const grupos = new Map<
      string,
      { chave: string; rotulo: string; itens: PedidoComercial[]; curto: boolean }
    >();
    // A chave do dia sai de `chaveDoDia`, que lê o fuso da ORGANIZAÇÃO — e não
    // de `getFullYear()/getMonth()/getDate()`, que leem o fuso do runtime e
    // faziam o servidor (UTC) e o navegador (UTC−3) discordarem na hidratação.
    const hoje = new Date();
    const hojeChave = chaveDoDia(hoje);
    const ontemChave = chaveDoDia(new Date(hoje.getTime() - 86400000));
    for (const p of pedidos) {
      const d = new Date(p.created_at);
      const chave = chaveDoDia(d);
      let rotulo: string;
      // Pedido sem data válida: grupo próprio, com nome, e no FIM da lista (a
      // chave vazia é a menor em ordem decrescente). Sem este ramo a tela
      // imprimia "INVALID DATE" no cabeçalho — quando o `chaveDoDia` devolvia
      // data inventada, a tela nem chegava a renderizar.
      if (chave === "") rotulo = t("Sem data");
      else if (chave === hojeChave) rotulo = t("Hoje");
      else if (chave === ontemChave) rotulo = t("Ontem");
      else
        rotulo = d
          .toLocaleDateString(tagIdioma, {
            timeZone: FUSO_PADRAO,
            weekday: "long",
            day: "2-digit",
            month: "long",
            year: "numeric",
          })
          .toUpperCase();
      const g = grupos.get(chave) ?? {
        chave,
        rotulo,
        itens: [],
        // "Hoje"/"Ontem" são curtos e cabem no celular; datas longas viram
        // dd/mm, que é o que cabe sem empurrar a lista.
        curto: chave === hojeChave || chave === ontemChave,
      };
      g.itens.push(p);
      grupos.set(chave, g);
    }
    return [...grupos.values()].sort((a, b) => (a.chave < b.chave ? 1 : -1));
  }, [pedidos, tagIdioma, t]);

  return (
    <div className="min-h-full space-y-3 p-4 sm:p-6">
      <NexusPageHeader
        title={textos.titulo}
        subtitle={textos.subtitulo}
        actionsBelowTitle
        actions={
          <>
            {podeImportar && (
              <>
                <Button
                  variant="outline"
                  className="bg-surface"
                  onClick={() => void importarMercos()}
                  disabled={importandoMercos}
                  title={t("Entra no Mercos e importa os pedidos que ainda não existem")}
                >
                  <ArrowsClockwise size={16} className={importandoMercos ? "animate-spin" : ""} />
                  {importandoMercos ? t("Importando do Mercos…") : t("Importar pedidos Mercos")}
                </Button>
                {/* Decisão do dono (24/11): a superfície de colisões sai.
                    O dado e a reconciliação continuam gravados e consultáveis
                    pela API — remover tela não é apagar registro. */}
              </>
            )}
            {/* UM botão de imprimir, com o "o quê" dentro. Antes eram dois botões
                do mesmo peso e um aviso solto ("imprimindo os 50 mais recentes
                de 66") flutuando à direita, longe do botão que ele explicava. */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" className="bg-surface" disabled={imprimindoDia}>
                  <Printer size={16} />
                  {imprimindoDia ? t("Buscando o dia…") : t("Imprimir")}
                  <CaretDown size={12} className="opacity-60" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-72">
                <DropdownMenuItem onClick={() => void imprimirODia()}>
                  <Printer size={14} className="mr-2" />
                  {t("Imprimir o dia")}
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link
                    href={
                      selecionados.length > 0
                        ? `/app/pedidos/imprimir?ids=${selecionados.join(",")}`
                        : `/app/pedidos/imprimir?ids=${idsDoLoteImpresso.join(",")}`
                    }
                  >
                    <Printer size={14} className="mr-2" />
                    {t("Imprimir pedidos")}
                  </Link>
                </DropdownMenuItem>
                {/* O teto de 50 é deliberado (`lib/comercial/ids-do-lote.ts`) —
                    um PDF com 50 páginas fecha; 500 não. Mas um teto mudo é pior
                    que a falta dele: o dono pede "os pedidos do dia", recebe 50
                    e não tem como saber que 30 ficaram de fora. */}
                {selecionados.length === 0 && idsDoLoteImpresso.length < pedidos.length && (
                  <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
                    {t("imprimindo os 50 mais recentes de")} {pedidos.length}
                  </DropdownMenuLabel>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            {/* POSIÇÃO PEDIDA PELO DONO: "Imprimir" antes de "Criar pedido".
                O teste `pedidos-imprimir-dia.test.tsx` conta essa história —
                não é gosto de quem mexe, é ordem pedida. */}
            {podeCriar && (
              <Button asChild className="font-semibold">
                <Link href="/app/pedidos/novo">
                  <Plus size={16} weight="bold" /> {t("Criar pedido")}
                </Link>
              </Button>
            )}
          </>
        }
      />

      {/* OFFLINE / ERRO DE CARGA — a lista não pode ficar muda.
          Fora da rede, a casca do service worker abre e a lista continua na
          tela, mas desatualizada; sem o aviso, "nenhum pedido" era uma
          afirmação sobre o dado quando o problema era a conexão (F-28). */}
      {!online && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-warning/40 bg-warning-bg px-3.5 py-2.5"
        >
          <Warning size={16} className="shrink-0 text-warning-fg" aria-hidden />
          <p className="min-w-0 flex-1 text-sm text-warning-fg">
            {t(
              "Sem conexão. A lista pode estar desatualizada; os pedidos voltam quando a rede voltar.",
            )}
          </p>
          <Button size="sm" variant="outline" onClick={() => router.refresh()}>
            {t("Tentar novamente")}
          </Button>
        </div>
      )}
      {online && erroInicial && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-error/40 bg-error-bg px-3.5 py-2.5"
        >
          <Warning size={16} className="shrink-0 text-error-fg" aria-hidden />
          <p className="min-w-0 flex-1 text-sm text-error-fg">
            {t("Não foi possível carregar os pedidos.")}
          </p>
          <Button size="sm" variant="outline" onClick={() => router.refresh()}>
            {t("Tentar novamente")}
          </Button>
        </div>
      )}

      {/* Filtros: UMA linha, e o resto atrás do botão. O painel antigo gastava
          170px de altura — busca em linha própria, rótulo acima de cada select,
          botão de lupa que repetia o Enter — antes de mostrar o primeiro pedido.
          O que se usa todo dia cabe numa linha; o que se usa de vez em quando
          (condição, faixa de valor, filtro salvo) abre em um clique. */}
      <Card className="p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-0 flex-1 basis-full sm:basis-64">
            <MagnifyingGlass
              size={15}
              className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-text-subtle"
            />
            <Input
              value={filtros.busca}
              onChange={(e) => mudar({ busca: e.target.value }, true)}
              placeholder={t("Pedido, cliente, CNPJ ou número do Mercos")}
              aria-label={textos.buscar}
              className="h-9 bg-surface pl-9"
            />
          </div>

          <select
            aria-label={textos.statusLabel}
            value={filtros.status}
            onChange={(e) => mudar({ status: e.target.value })}
            className="h-9 min-w-0 flex-1 cursor-pointer rounded-md border border-input bg-surface px-2 text-sm font-medium sm:flex-none"
          >
            <option value="">{t("Pedidos ativos")}</option>
            {STATUS_DO_PEDIDO.map((st) => (
              <option key={st} value={st}>
                {ROTULO_DO_STATUS[st]}
              </option>
            ))}
          </select>

          {/* No celular, vendedor/origem/período moram atrás do botão de filtros:
              abertos por padrão, os quatro selects empurravam o primeiro pedido
              para fora da tela. No desktop ficam na mesma linha, como antes
              (`contents` dissolve o wrapper no layout do pai). */}
          <div className={avancadosAbertos ? "contents" : "hidden sm:contents"}>
            <select
              aria-label={t("Vendedor")}
              value={filtros.meus ? "meus" : filtros.vendedorId || ""}
              onChange={(e) => {
                const v = e.target.value;
                if (v === "meus") mudar({ meus: true, vendedorId: "" });
                else if (v === "") mudar({ meus: false, vendedorId: "" });
                else mudar({ meus: false, vendedorId: v });
              }}
              className="h-9 cursor-pointer rounded-md border border-input bg-surface px-2 text-sm font-medium"
            >
              <option value="">{t("Todos os vendedores")}</option>
              <option value="meus">{textos.meus}</option>
              {vendedores.map((v) => (
                <option key={v.user_id} value={v.user_id}>
                  {v.nome || v.user_id.slice(0, 8)}
                </option>
              ))}
              {filtros.vendedorId &&
                !filtros.meus &&
                !vendedores.some((v) => v.user_id === filtros.vendedorId) && (
                  <option value={filtros.vendedorId}>{rotuloDoVendedor}</option>
                )}
            </select>

            <select
              aria-label={t("Origem")}
              value={filtros.origem}
              onChange={(e) => mudar({ origem: e.target.value })}
              className="h-9 cursor-pointer rounded-md border border-input bg-surface px-2 text-sm font-medium"
            >
              <option value="">{t("Todas as plataformas")}</option>
              {Object.entries(ROTULO_DA_ORIGEM).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>

            {/*
            PERÍODO na mesma linha porque é filtro como os outros — e não dentro
            dos "avançados", porque o pedido mais comum desta tela é "os pedidos
            de hoje", e quem procura coisa comum dentro do que está marcado como
            avançado não encontra.
          */}
            <FiltroPorPeriodo de={filtros.de} ate={filtros.ate} aoMudar={(patch) => mudar(patch)} />
          </div>

          <Button
            type="button"
            size="sm"
            variant={avancadosAbertos || contaAvancados(filtros) > 0 ? "default" : "outline"}
            // `bg-surface` só quando é secundário: no variant default ele
            // apagava o roxo e o botão ativo ficava idêntico ao inativo.
            className={
              "h-9 " + (avancadosAbertos || contaAvancados(filtros) > 0 ? "" : "bg-surface")
            }
            aria-expanded={avancadosAbertos}
            onClick={() => setAvancadosAbertos((v) => !v)}
          >
            <Funnel size={14} />
            {textos.avancados}
            {contaAvancados(filtros) > 0 ? ` (${contaAvancados(filtros)})` : ""}
          </Button>

          {/* Troca de visão: um segmentado, não três botões de mesmo peso. No
              celular ele some — três botões custam uma linha inteira e a lista
              compacta já é a visão certa para 390px. */}
          <div className="ml-auto hidden items-center gap-0.5 rounded-lg border border-border bg-stage-2 p-0.5 sm:flex">
            {(
              [
                ["cartoes", textos.cartoes],
                ["tabela", textos.tabela],
                ["quadro", textos.quadro],
              ] as const
            ).map(([valor, rotulo]) => (
              <button
                key={valor}
                type="button"
                onClick={() => setVisao(valor)}
                aria-pressed={visao === valor}
                className={
                  "h-8 rounded-md px-2.5 text-xs font-medium transition-colors " +
                  (visao === valor
                    ? "bg-surface text-text shadow-sm"
                    : "text-muted-foreground hover:text-text")
                }
              >
                {rotulo}
              </button>
            ))}
          </div>
        </div>

        {avancadosAbertos && (
          <div className="mt-3 flex flex-wrap items-end gap-3 border-t border-border pt-3">
            <div className="w-full space-y-1.5 sm:w-40">
              <label
                className="block text-xs font-medium text-muted-foreground"
                htmlFor="f-condicao"
              >
                {textos.condicao}
              </label>
              <Input
                id="f-condicao"
                value={filtros.condicao}
                onChange={(e) => mudar({ condicao: e.target.value }, true)}
                placeholder="30/60"
                className="h-9 bg-surface"
              />
            </div>
            <FilterNumber
              id="f-vmin"
              label={textos.valorMin}
              value={filtros.valorMin}
              onChange={(valorMin) => mudar({ valorMin })}
              placeholder="0,00"
            />
            <FilterNumber
              id="f-vmax"
              label={textos.valorMax}
              value={filtros.valorMax}
              onChange={(valorMax) => mudar({ valorMax })}
              placeholder="0,00"
            />
            <div className="ml-auto">
              <FilterActions>
                <SavedFilters
                  names={Object.keys(filtrosSalvos)}
                  onApply={(nome) => {
                    const f = filtrosSalvos[nome];
                    if (f) aplicarSalvo(f);
                  }}
                  onSave={(nome) => gravarSalvos({ ...filtrosSalvos, [nome]: filtros })}
                  onRemove={(nome) => {
                    const prox = { ...filtrosSalvos };
                    delete prox[nome];
                    gravarSalvos(prox);
                  }}
                  texts={{
                    savePlaceholder: textos.nomeFiltro,
                    saveButton: textos.salvarFiltro,
                    applyPlaceholder: textos.salvos,
                    removeLabel: textos.excluir,
                  }}
                />
              </FilterActions>
            </div>
          </div>
        )}

        {chips.length > 0 && (
          <div className="mt-3 border-t border-border pt-2">
            <FilterChips chips={chips} onClearAll={limparFiltros} clearLabel={textos.limpar} />
          </div>
        )}
      </Card>

      {/* Barra de massa */}
      {podeCriar && selecionados.length > 0 && (
        <Card className="hover-raise flex flex-wrap items-center gap-2 p-3 text-sm">
          {/* A barra de massa aparecia sem anúncio: quem usa leitor de tela
              marcava linhas e não sabia quantas. `role=status` + `aria-live`
              anuncia a contagem sem tirar o foco do que a pessoa está fazendo. */}
          <span className="sr-only" role="status" aria-live="polite">
            {selecionados.length} {t("selecionados")}
          </span>
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-text tabular-nums">
            {selecionados.length}
          </span>
          <span className="text-muted-foreground">{t("selecionados")}</span>
          <Button size="sm" onClick={() => void avancarEmMassa()}>
            {textos.avancarSelecionados}
          </Button>
          <Button size="sm" onClick={aprovarEmMassa}>
            {textos.aprovarSelecionados}
          </Button>
          <Button size="sm" variant="outline" onClick={cancelarEmMassa}>
            {textos.cancelarSelecionados}
          </Button>
          <Button size="sm" variant="outline" onClick={exportar}>
            {textos.exportar}
          </Button>
          <Button size="sm" variant="outline" asChild>
            <Link href={`/app/pedidos/imprimir?ids=${selecionados.join(",")}`}>
              {textos.imprimirSelecionados}
            </Link>
          </Button>
          {/* O que destrói fica longe do que avança: separador + ponta direita. */}
          {podeExcluir && (
            <>
              <span aria-hidden className="mx-1 hidden h-5 w-px bg-border sm:block" />
              <Button
                size="sm"
                variant="destructive"
                className="sm:ml-auto"
                onClick={() => void excluirEmMassa()}
              >
                {textos.excluirSelecionados}
              </Button>
            </>
          )}
        </Card>
      )}

      {!carregando && totalNoPeriodo !== null && totalNoPeriodo > pedidos.length ? (
        <RecorteDaLista
          mostrados={pedidos.length}
          total={totalNoPeriodo}
          descricao="pedidos no período"
        />
      ) : null}

      {carregando ? (
        <div className="space-y-2" aria-live="polite">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-3/4" />
        </div>
      ) : pedidos.length === 0 && chips.length > 0 ? (
        <EmptyFilterResults primary={{ label: textos.limpar, onClick: limparFiltros }} />
      ) : pedidos.length === 0 ? (
        <EmptyState
          icon={Receipt}
          headline={textos.vazio}
          subcopy={textos.vazioDica}
          primary={podeCriar ? { label: textos.novo, href: "/app/pedidos/novo" } : undefined}
        />
      ) : visao === "cartoes" ? (
        // LISTA COMPACTA. Cada pedido ocupava ~170px: quatro linhas de 13px
        // dentro de um cartão, com o valor escondido no fim e metade da direita
        // vazia. Em 1000px de tela cabiam 4 pedidos. Agora cabe o dobro, e a
        // informação que se procura primeiro — número, cliente, valor, dia —
        // fica na mesma linha de leitura.
        <div className="space-y-5">
          {porDia.map((g) => {
            /**
             * ORÇAMENTO NÃO É PEDIDO — e cancelado também não.
             *
             * O cabeçalho do dia somava TODOS os cartões: "8 pedidos ·
             * R$ 10.345,80" incluía três "Em orçamento" (R$ 7.006) e um
             * cancelado. Quem lê o número como venda do dia lê errado — e é
             * exatamente para isso que o cabeçalho existe (reclamação do dono,
             * 26/11/2026: "separe pedido de orçamento, pois orçamento não é
             * pedido").
             *
             * A regra é por STATUS, não por heurística: `rascunho` é o rótulo
             * "Em orçamento" e `cancelado` é passado. Cada parcela aparece com
             * o próprio nome, e a soma das linhas fecha o total — número que não
             * fecha consigo mesmo é o defeito que a faixa da Expedição teve.
             */
            /**
             * ORÇAMENTO NÃO É PEDIDO — e cancelado também não.
             *
             * O cabeçalho do dia somava TODOS os cartões: "8 pedidos ·
             * R$ 10.345,80" incluía três "Em orçamento" (R$ 7.006) e um
             * cancelado. Quem lê o número como venda do dia lê errado.
             * A partição mora em `lib/pedidos/partir-do-dia.ts`, com teste.
             */
            const partes = partirDoDia(g.itens);
            const moeda = g.itens[0]?.moeda ?? "BRL";
            const marcadosNoDia = g.itens.filter((p) => selecionados.includes(p.id)).length;
            return (
              <section key={g.chave} aria-label={g.rotulo}>
                <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-1">
                  <div className="flex min-w-0 items-center gap-1.5">
                    {podeCriar && (
                      <CaixaDeSelecao
                        marcada={marcadosNoDia === g.itens.length && g.itens.length > 0}
                        parcial={marcadosNoDia > 0 && marcadosNoDia < g.itens.length}
                        aoMudar={() => alternarDia(g.itens)}
                        rotulo={`${textos.selecionarTodos} · ${g.rotulo}`}
                      />
                    )}
                    <p className="min-w-0 truncate text-[12px] font-semibold tracking-[0.08em] whitespace-nowrap text-text-subtle uppercase">
                      {/* No celular o rótulo longo ("QUINTA-FEIRA, 15 DE OUTUBRO
                          DE 2026") quebrava em duas linhas e empurrava a lista.
                          "Hoje"/"Ontem" são curtos e ficam inteiros; as datas
                          viram dd/mm, que diz o mesmo e cabe. */}
                      <span className="sm:hidden">
                        {g.curto
                          ? g.rotulo
                          : g.chave
                            ? `${g.chave.slice(8, 10)}/${g.chave.slice(5, 7)}`
                            : g.rotulo}
                      </span>
                      <span className="hidden sm:inline">{g.rotulo}</span>
                    </p>
                  </div>
                  {/*
                    LEGÍVEL, não "informação de rodapé". A linha era 11px cinza e
                    o dono pediu maior: é o número que responde "quanto vendi
                    hoje" — o resto da tela existe para ele. Vendas e orçamentos
                    sobem para 15/16px com peso e a mesma cor de texto; cancelados
                    seguem em 12px com `text-error-fg`, para não se confundirem
                    com venda. `flex-wrap` porque em 390px as parcelas não cabem
                    todas numa linha.
                  */}
                  <p className="flex w-full min-w-0 flex-wrap items-baseline justify-start gap-x-2 gap-y-0.5 text-left text-xs text-text-subtle tabular-nums sm:w-auto sm:flex-none sm:shrink-0 sm:justify-end sm:text-right sm:whitespace-nowrap">
                    <span className="text-[15px] font-semibold text-text sm:text-base">
                      {partes.vendas.n} {partes.vendas.n === 1 ? t("pedido") : t("pedidos")} ·{" "}
                      {comoMoeda(partes.vendas.total, moeda)}
                    </span>
                    {partes.orcamentos.n > 0 && (
                      <span className="text-[15px] font-semibold text-text sm:text-base">
                        · {partes.orcamentos.n}{" "}
                        {partes.orcamentos.n === 1 ? t("orçamento") : t("orçamentos")} ·{" "}
                        {comoMoeda(partes.orcamentos.total, moeda)}
                      </span>
                    )}
                    {partes.cancelados.n > 0 && (
                      <span className="text-error-fg">
                        · {partes.cancelados.n} {t("cancelado")} ·{" "}
                        {comoMoeda(partes.cancelados.total, moeda)}
                      </span>
                    )}
                  </p>
                </div>
                <div className="divide-y divide-border overflow-hidden rounded-xl border border-border fill-well">
                  {g.itens.map((p) => {
                    // Quem EMITIU (created_by) antes do badge de origem: o
                    // rótulo "Vendedor" dizia a procedência, não a pessoa.
                    const emissor = p.emitente_nome ?? ROTULO_DA_ORIGEM[p.origem] ?? p.origem;
                    // Documento e condição — e só. A origem entrava como
                    // fallback e imprimia "Vendedor" embaixo do nome do
                    // cliente, que se lê como o papel de uma pessoa e não
                    // informa nada; a origem já é filtrável acima.
                    const detalhe = [p.cliente_documento, p.condicao_pagamento]
                      .filter((v): v is string => Boolean(v && v.trim()))
                      .join(" · ");
                    // A data sai da MESMA chave do agrupamento (`chaveDoDia`,
                    // fuso da organização) — `toLocaleDateString` aqui daria um
                    // dia diferente entre servidor e navegador, que é o #418.
                    const dia = p.created_at ? chaveDoDia(new Date(p.created_at)) : "";
                    const diaCurto = dia ? `${dia.slice(8, 10)}/${dia.slice(5, 7)}` : "—";
                    const marcado = selecionados.includes(p.id);
                    return (
                      <div
                        key={p.id}
                        // O foco de teclado contorna a LINHA: o anel no número
                        // do pedido era pequeno demais para dizer onde o Tab
                        // está numa lista densa. O link suprime o próprio
                        // outline para não desenhar dois anéis.
                        className={cn(
                          "relative flex items-center gap-3 px-3 py-2.5 transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-[-2px] has-[:focus-visible]:outline-accent-ink",
                          marcado ? "bg-accent-soft/60" : "hover:bg-muted/40",
                        )}
                      >
                        {podeCriar && (
                          <CaixaDeSelecao
                            marcada={marcado}
                            aoMudar={() => alternar(p.id)}
                            rotulo={rotuloNumeroDoPedido(p.numero, p.numero_mercos)}
                            className="relative z-10"
                          />
                        )}
                        <div className="flex min-w-0 flex-1 items-center gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              {/* Link ESTICADO: o número é o único texto do
                                  link (nome acessível e alvo do teste e2e), e o
                                  `after` cobre a linha inteira para o clique em
                                  qualquer ponto abrir a ficha. Antes o link
                                  envolvia a linha toda e o nome acessível virava
                                  "PED-1 Aprovado CLIENTE R$…". */}
                              <Link
                                href={`/app/pedidos/${p.id}`}
                                className="shrink-0 text-sm font-semibold whitespace-nowrap text-accent-ink after:absolute after:inset-0 after:content-[''] focus-visible:outline-hidden"
                              >
                                <NumeroDoPedido numero={p.numero} numeroMercos={p.numero_mercos} />
                              </Link>
                              <PillDoStatus status={p.status as StatusDoPedido} />
                              <SeloMercos numeroMercos={p.numero_mercos} />
                            </div>
                            <p className="truncate text-sm font-medium text-text">
                              {p.cliente_nome}
                            </p>
                            {detalhe && (
                              // Na linha selecionada o texto secundário sobe um
                              // degrau: o fundo do accent-soft come parte do
                              // contraste, e `subtle` cairia para 4,4:1 no tema
                              // claro (medido no DOM).
                              <p
                                className={cn(
                                  "truncate text-xs",
                                  marcado ? "text-text-muted" : "text-text-subtle",
                                )}
                              >
                                {detalhe}
                              </p>
                            )}
                          </div>
                          <div className="shrink-0 text-right">
                            <p className="text-sm font-semibold text-text tabular-nums">
                              {comoMoeda(p.total_cents, p.moeda)}
                            </p>
                            {/* QUEM EMITIU, não de onde veio.
                                O nome vem de `lib/comercial/emitente.ts`
                                (`created_by` resolvido). Quando ele não resolve
                                — importação, IA, instalação sem service role —
                                o cartão cai no rótulo de origem, que ao menos
                                diz que origem houve; o UUID de quem criou nunca
                                aparece (`tests/unit/pedidos-emissao`).
                                O `·` é o vínculo com a linha: sem ele o texto lê
                                "Daniel" solto ao lado do total.
                                O dia NÃO se repete: ele já é o título do grupo
                                (HOJE, ONTEM…) — por isso só entra quando não há
                                emissor a dizer. */}
                            <p
                              className={cn(
                                "max-w-44 truncate text-xs",
                                marcado ? "text-text-muted" : "text-text-subtle",
                              )}
                            >
                              {emissor ? (
                                <span>· {emissor}</span>
                              ) : (
                                <span className="tabular-nums">{diaCurto}</span>
                              )}
                            </p>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      ) : visao === "quadro" ? (
        <div className="flex gap-3 overflow-x-auto pb-2">
          {STATUS_DO_PEDIDO.map((s) => (
            <div key={s} className="w-64 shrink-0 rounded-lg border bg-muted/30 p-2">
              <p className="mb-2 px-1 text-sm font-medium text-text">
                {ROTULO_DO_STATUS[s]} ({porStatus.get(s)?.length ?? 0})
              </p>
              <div className="space-y-2">
                {(porStatus.get(s) ?? []).map((p) => (
                  <Card key={p.id} className="p-3">
                    <p className="text-sm font-medium">{numeroDoPedido(p.numero)}</p>
                    <p className="truncate text-sm">{p.cliente_nome}</p>
                    <p className="text-sm font-semibold tabular-nums">
                      {comoMoeda(p.total_cents, p.moeda)}
                    </p>
                    {podeCriar && p.status === "concluido" && (
                      <Button size="sm" variant="outline" className="mt-2" asChild>
                        <Link href={`/app/expedicao/nova?q=${p.numero}`}>
                          {t("Incluir na expedição")}
                        </Link>
                      </Button>
                    )}
                    {podeCriar && PROXIMO_STATUS[p.status as StatusDoPedido] && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="mt-2"
                        onClick={() =>
                          void mudarStatus(p.id, PROXIMO_STATUS[p.status as StatusDoPedido]!)
                        }
                      >
                        {textos.avancar} →
                      </Button>
                    )}
                  </Card>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border fill-well">
          <Table>
            {/*
              A ORDEM É INFORMAÇÃO, E ELA NÃO ESTAVA NA TABELA.
              A lista sai do servidor por `numero` desc (page.tsx). Quem usa
              leitor de tela não tem como saber por que a linha 1 é a 1 — nem
              que a ordem não muda ao clicar no cabeçalho (não há ordenação
              interativa aqui). `caption` em `sr-only`: descreve sem ocupar
              pixel no meio de uma lista densa.
            */}
            <TableCaption className="sr-only">
              {t("Pedidos, do mais recente para o mais antigo pelo número.")}
            </TableCaption>
            <TableHeader>
              <TableRow className="bg-stage-2/60 hover:bg-stage-2/60">
                {podeCriar && (
                  <TableHead className="px-3">
                    <CaixaDeSelecao
                      marcada={selecionados.length === pedidos.length && pedidos.length > 0}
                      parcial={selecionados.length > 0 && selecionados.length < pedidos.length}
                      aoMudar={() =>
                        setSelecionados(
                          selecionados.length === pedidos.length ? [] : pedidos.map((p) => p.id),
                        )
                      }
                      rotulo={textos.selecionarTodos}
                    />
                  </TableHead>
                )}
                <TableHead>Nº</TableHead>
                <TableHead>Cliente</TableHead>
                <TableHead>Data</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Origem</TableHead>
                <TableHead>PDF</TableHead>
                <TableHead>{textos.verDetalhe}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pedidos.map((p) => {
                const badge = badgeDaOrigem(p.origem);
                const aberto = expandido === p.id;
                return (
                  <React.Fragment key={p.id}>
                    <TableRow className="row-hover">
                      {podeCriar && (
                        <TableCell>
                          <CaixaDeSelecao
                            marcada={selecionados.includes(p.id)}
                            aoMudar={() => alternar(p.id)}
                            rotulo={rotuloNumeroDoPedido(p.numero, p.numero_mercos)}
                          />
                        </TableCell>
                      )}
                      <TableCell className="font-medium">
                        <NumeroDoPedido numero={p.numero} numeroMercos={p.numero_mercos} />
                      </TableCell>
                      <TableCell>{p.cliente_nome}</TableCell>
                      <TableCell className="text-muted-foreground">
                        {new Date(p.created_at).toLocaleDateString(tagIdioma, {
                          timeZone: FUSO_PADRAO,
                        })}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {comoMoeda(p.total_cents, p.moeda)}
                      </TableCell>
                      <TableCell>
                        <PillDoStatus status={p.status as StatusDoPedido} />
                        <SeloMercos numeroMercos={p.numero_mercos} />
                      </TableCell>
                      <TableCell>
                        <span
                          className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${badge.classe}`}
                        >
                          {badge.rotulo}
                        </span>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <Link
                          href={`/api/v1/commercial-orders/${p.id}/pdf`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="underline underline-offset-4"
                        >
                          {textos.verPdf}
                        </Link>
                        <span className="mx-1 text-muted-foreground">·</span>
                        <Link
                          href={`/api/v1/commercial-orders/${p.id}/pdf?destino=baixar`}
                          className="underline underline-offset-4"
                        >
                          {textos.baixarPdf}
                        </Link>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <button
                          type="button"
                          className="underline underline-offset-4"
                          onClick={() => setExpandido(aberto ? null : p.id)}
                        >
                          {aberto ? "−" : "+"}
                        </button>
                        {podeCriar && p.status === "concluido" && (
                          <>
                            <span className="mx-1 text-muted-foreground">·</span>
                            <Link
                              href={`/app/expedicao/nova?q=${p.numero}`}
                              className="underline underline-offset-4"
                            >
                              {t("Incluir na expedição")}
                            </Link>
                          </>
                        )}
                        {podeCriar && (
                          <>
                            <span className="mx-1 text-muted-foreground">·</span>
                            <button
                              type="button"
                              className="underline underline-offset-4"
                              onClick={() => void duplicar(p.id)}
                            >
                              {textos.duplicar}
                            </button>
                          </>
                        )}
                      </TableCell>
                    </TableRow>
                    {aberto && (
                      <TableRow className="bg-muted/20 hover:bg-muted/20">
                        <TableCell colSpan={podeCriar ? 9 : 8}>
                          <TimelineDoPedido id={p.id} />
                        </TableCell>
                      </TableRow>
                    )}
                  </React.Fragment>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
      {pedidos.length > 0 && (
        <Button size="sm" variant="outline" onClick={exportar}>
          {textos.exportar} (CSV)
        </Button>
      )}
    </div>
  );
}
