"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { nexusToast as toast } from "@/components/nexus-ui/feedback/nexus-toast";
import { NexusPageHeader } from "@/components/nexus-ui/layout/NexusPageHeader";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useConfirmar } from "@/components/nexus-ui/forms/ConfirmacaoProvider";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { copyToClipboard } from "@/lib/clipboard";
import { legendaDoEnvio } from "@/lib/comercial/legenda-orcamento";
import { cnpjFormatadoDoCadastro } from "@/lib/contacts/documento-do-cadastro";
import { municipioDoContato } from "@/lib/contacts/endereco-em-linha";
import { nomeDeExibicao } from "@/lib/contacts/nome-de-exibicao";
import { comoMoeda, numeroDoPedido } from "@/lib/format/moeda";
import {
  numeroMercosEhReferencia,
  rotuloNumeroDoPedido,
} from "@/components/pedidos/numero-do-pedido";
import { margemDoPedido, type CustoDoPedido } from "@/lib/comercial/custo-do-pedido";
import type { ItemDoPedido, PedidoComercial, StatusDoPedido } from "@/lib/schemas/pedidos";

import { PillDoStatus, SeloMercos } from "../_pills";
import { FotosDoProduto } from "../../products/_fotos";
import { EditorDeItens } from "./_editar-itens";

export interface ContatoDoPedido {
  id: string;
  nome: string;
  documento: string | null;
  fone: string | null;
  email: string | null;
  cidade: string | null;
  uf: string | null;
  /** Endereço em linha para sugerir como entrega (só sugere, nunca impõe). */
  endereco: string | null;
}

/** Avanço permitido direto da ficha (mesma ordem da lista). */
const PROXIMO_STATUS: Partial<Record<StatusDoPedido, StatusDoPedido>> = {
  rascunho: "aprovado",
  em_analise: "aprovado",
  aprovado: "faturado",
  // `concluido` NÃO avança por aqui: sair de "Em aberto" é entrar numa carga,
  // e quem faz isso é a Expedição. O próximo passo da ficha é um link para a
  // fila, não um PATCH para `expedido` sem carga.
  faturado: "expedido",
  expedido: "entregue",
};

/** Onde "Concluir no ERP" aparece: o pedido ainda está em negociação. */
const PODE_CONCLUIR: StatusDoPedido[] = ["rascunho", "em_analise", "aprovado"];

const ROTULO_ACAO_AVANCAR: Partial<Record<StatusDoPedido, string>> = {
  rascunho: "Aprovar pedido",
  em_analise: "Aprovar pedido",
  aprovado: "Faturar pedido",
  faturado: "Expedir pedido",
  expedido: "Marcar entregue",
};

/** 0297: como cada campo da revisão do Mercos aparece para quem lê a ficha. */
const ROTULO_DA_MUDANCA: Record<string, string> = {
  cliente_nome: "Cliente",
  cliente_documento: "Documento",
  condicao_pagamento: "Condição de pagamento",
  frete_cents: "Frete",
  subtotal_cents: "Subtotal",
  total_cents: "Total",
  itens: "Quantidade total",
  cidade: "Cidade/UF",
};

/** Campos que a revisão devolve em centavos — sem isto, "66237" na tela. */
const MUDANCA_EM_DINHEIRO = new Set(["frete_cents", "subtotal_cents", "total_cents"]);

interface ExecucaoMercosNaTela {
  id: string;
  status: "queued" | "running" | "success" | "partial" | "error";
  summary: Record<string, unknown> | null;
}

interface RevisaoDoPedido {
  numero: number;
  status: string;
  motivo?: string | null;
  mudancas?: unknown[];
  /** Identidade do Mercos; a tela mostra `numero` local. */
  numero_mercos?: number | null;
}

/**
 * O resultado da revisão para ESTE pedido, lido do `summary` da execução.
 *
 * A execução pode revisar vários números (janela recente) ou nenhum (quando
 * outra já estava rodando). Sem este recorte, o toast diria "sincronizado"
 * mesmo quando o pedido aberto não foi tocado.
 */
export function revisaoDoPedido(
  summary: Record<string, unknown> | null | undefined,
  pedido: { numero: number; numero_mercos?: number | null },
) {
  const lista = summary?.revisao;
  if (!Array.isArray(lista)) return null;
  // A tela mostra o `numero` LOCAL; a run revisa o `numero_mercos`. Casa as
  // duas identidades: colisão (70006/19722) e pedido normal (19882).
  return (
    (lista as RevisaoDoPedido[]).find(
      (r) =>
        Number(r?.numero) === pedido.numero ||
        (pedido.numero_mercos != null && Number(r?.numero_mercos) === pedido.numero_mercos),
    ) ?? null
  );
}

/**
 * Acompanha a execução enfileirada até ela sair de `queued`/`running`.
 *
 * O scrape abre um navegador de verdade e pode levar minutos. A tela espera
 * por ~3 minutos e então devolve o controle: um spinner infinito é pior que
 * um aviso honesto de "ainda está rodando", porque o worker termina sozinho e
 * o dado aparece no próximo carregamento.
 */
async function esperarExecucaoDoMercos(id: string): Promise<ExecucaoMercosNaTela | null> {
  for (let tentativa = 0; tentativa < 90; tentativa += 1) {
    const corpo = await apiClient.get<{ data: { execucao: ExecucaoMercosNaTela | null } }>(
      `/api/v1/commercial-orders/importar-mercos?id=${encodeURIComponent(id)}`,
    );
    const execucao = corpo.data.execucao;
    if (execucao && execucao.status !== "queued" && execucao.status !== "running") {
      return execucao;
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  return null;
}

/** Um valor da revisão como a ficha mostra: dinheiro formatado, resto literal. */
function valorDaMudanca(campo: string, valor: string | number | null, moeda: string): string {
  if (valor === null || valor === undefined || valor === "") return "—";
  if (MUDANCA_EM_DINHEIRO.has(campo)) return comoMoeda(Number(valor), moeda);
  return String(valor);
}

/**
 * Seção FINANCEIRO da ficha do pedido — recebíveis gerados, com ação de
 * gerar e atalho para a central. O vínculo NF aparece quando existir.
 */
function FinanceiroDoPedido({ pedidoId, status }: { pedidoId: string; status: string }) {
  const t = useT();
  const tagDoIdioma = useTagDeIdioma();
  const [linhas, setLinhas] = React.useState<
    | {
        id: string;
        parcela_n: number;
        total_parcelas: number;
        valor_original_cents: number;
        vencimento: string;
        situacao: string;
        saldo_cents: number;
      }[]
    | null
  >(null);
  const [gerando, setGerando] = React.useState(false);
  // Falha de leitura NÃO é "sem financeiro": o catch antigo fazia
  // `setLinhas([])` e a tela dizia "Sem financeiro gerado para este pedido"
  // depois de um erro de rede — o operador gerava de novo um financeiro que
  // já existia. O estado de erro é próprio e tem saída (tentar de novo).
  const [erroLeitura, setErroLeitura] = React.useState(false);

  const recarregar = React.useCallback(async () => {
    try {
      const corpo = await apiClient.get<{ data: NonNullable<typeof linhas> }>(
        `/api/v1/financeiro/recebiveis?pedido_id=${pedidoId}&limit=100`,
      );
      setLinhas(corpo.data ?? []);
      setErroLeitura(false);
    } catch {
      setErroLeitura(true);
    }
    // O `status` viaja nas dependências de propósito: o "Faturar pedido" gera
    // os recebíveis DENTRO do PATCH, e sem este refetch o card continuava
    // dizendo "Sem financeiro gerado" até um F5 — medido pela jornada e2e.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- status é o GATILHO do refetch, não um dado lido aqui
  }, [pedidoId, status]);

  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void recarregar();
  }, [recarregar]);

  async function gerar() {
    setGerando(true);
    try {
      await apiClient.post("/api/v1/financeiro/gerar", { order_id: pedidoId });
      toast.success(t("Financeiro gerado"));
      await recarregar();
    } catch (e) {
      showApiError(e);
    } finally {
      setGerando(false);
    }
  }

  return (
    <Card className="hover-raise space-y-2 p-4">
      <p className="text-xs font-semibold tracking-wide text-muted-foreground">{t("FINANCEIRO")}</p>
      {linhas === null ? (
        <p className="text-xs text-muted-foreground">…</p>
      ) : erroLeitura ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm text-error-fg">
            {t("Não foi possível carregar o financeiro deste pedido.")}
          </p>
          <Button size="sm" variant="outline" onClick={() => void recarregar()}>
            {t("Tentar de novo")}
          </Button>
        </div>
      ) : linhas.length === 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm text-muted-foreground">
            {t("Sem financeiro gerado para este pedido.")}
          </p>
          <Button size="sm" variant="outline" onClick={() => void gerar()} disabled={gerando}>
            {gerando ? t("Gerando…") : t("Gerar financeiro")}
          </Button>
        </div>
      ) : (
        <ul className="space-y-1 text-sm">
          {linhas.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center gap-2">
              <span className="tabular-nums">
                {l.parcela_n}/{l.total_parcelas} · {comoMoeda(l.valor_original_cents, "BRL")}
              </span>
              <span className="text-xs text-muted-foreground">
                {new Date(`${l.vencimento}T12:00:00Z`).toLocaleDateString(tagDoIdioma)} ·{" "}
                {l.situacao}
              </span>
              <span className="ml-auto">
                <Button size="sm" variant="ghost" asChild>
                  <Link href="/app/financeiro">{t("Ver financeiro")}</Link>
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/**
 * Seção FISCAL da ficha do pedido — notas vinculadas, com emitir, XML e
 * DANFE. Pedido sem NF não é erro: a seção mostra o vazio com a ação.
 */
function FiscalDoPedido({
  pedidoId,
  exigeNf,
  podeEditar,
  aoAlternarNf,
}: {
  pedidoId: string;
  exigeNf: boolean;
  podeEditar: boolean;
  aoAlternarNf: (marcar: boolean) => Promise<void>;
}) {
  const t = useT();
  const [salvandoNf, setSalvandoNf] = React.useState(false);
  const [notas, setNotas] = React.useState<
    | {
        id: string;
        numero: number | null;
        serie: string;
        status: string;
        chave_acesso: string | null;
        erro: string | null;
      }[]
    | null
  >(null);
  const [emitindo, setEmitindo] = React.useState(false);
  // Mesmo defeito do financeiro: falha de rede virava "Pedido sem nota
  // fiscal", e o operador emitia uma segunda NF-e sem saber que a primeira
  // existia. Erro é erro; vazio é vazio.
  const [erroLeitura, setErroLeitura] = React.useState(false);

  const recarregar = React.useCallback(async () => {
    try {
      const corpo = await apiClient.get<{ data: NonNullable<typeof notas> }>(
        `/api/v1/invoices?order_id=${pedidoId}`,
      );
      setNotas(corpo.data ?? []);
      setErroLeitura(false);
    } catch {
      setErroLeitura(true);
    }
  }, [pedidoId]);

  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void recarregar();
  }, [recarregar]);

  async function emitir() {
    setEmitindo(true);
    try {
      await apiClient.post("/api/v1/invoices", { order_id: pedidoId });
      toast.success(t("Nota enfileirada para emissão"));
      await recarregar();
    } catch (e) {
      showApiError(e);
    } finally {
      setEmitindo(false);
    }
  }

  /**
   * Nota CANCELADA não é nota viva: o pedido pode — e deve — emitir outra.
   *
   * Medido em 25/11/2026: a nota 4673 foi autorizada e depois cancelada porque
   * o pedido ganhou item novo. A ficha do pedido mostrava a nota cancelada e
   * **nenhum jeito de emitir de novo** — o botão "Emitir NF-e" só aparecia com
   * zero notas. O backend sempre aceitou (a trava é `status <> 'cancelada'`);
   * era a tela que escondia a saída, e o operador ficou sem próxima ação.
   *
   * `denegada` entra na mesma lista por outro motivo: denegação não autoriza o
   * fato, então também não impede uma nota nova. `erro` NÃO entra: essa nota
   * ainda pode ser reenviada, e criar outra duplicaria o documento.
   */
  const notasTerminais = new Set(["cancelada", "denegada"]);
  const temNotaViva = (notas ?? []).some((n) => !notasTerminais.has(n.status));
  const podeEmitirNova = notas !== null && notas.length > 0 && !temNotaViva;

  return (
    <Card className="hover-raise space-y-2 p-4">
      <p className="text-xs font-semibold tracking-wide text-muted-foreground">{t("FISCAL")}</p>
      {/* Marcar depois que o pedido existe. O servidor sempre aceitou
          (`exige_nf` no PATCH); faltava a porta na ficha — quem esquecia no
          editor refazia o pedido para o Meu Dia cobrar a nota. Desmarcar não
          cancela nota emitida: quem barra é a emissão. */}
      <label
        htmlFor="pedido-com-nf"
        className="flex cursor-pointer items-center gap-2 text-sm"
        title={t("Este pedido é com NF")}
      >
        <input
          id="pedido-com-nf"
          type="checkbox"
          checked={exigeNf}
          disabled={!podeEditar || salvandoNf}
          onChange={(e) => {
            const marcar = e.target.checked;
            setSalvandoNf(true);
            void aoAlternarNf(marcar).finally(() => setSalvandoNf(false));
          }}
          className="h-4 w-4 rounded-sm border-border accent-primary"
        />
        <span>{t("Pedido com nota fiscal")}</span>
      </label>
      {notas === null ? (
        <p className="text-xs text-muted-foreground">…</p>
      ) : erroLeitura ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm text-error-fg">
            {t("Não foi possível carregar as notas deste pedido.")}
          </p>
          <Button size="sm" variant="outline" onClick={() => void recarregar()}>
            {t("Tentar de novo")}
          </Button>
        </div>
      ) : notas.length === 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm text-muted-foreground">{t("Pedido sem nota fiscal.")}</p>
          <Button size="sm" variant="ghost" onClick={() => void emitir()} disabled={emitindo}>
            {emitindo ? t("Enviando…") : t("Emitir NF-e")}
          </Button>
        </div>
      ) : (
        <ul className="space-y-1 text-sm">
          {notas.map((n) => (
            <li key={n.id} className="flex flex-wrap items-center gap-2">
              <span className="font-medium tabular-nums">
                {n.numero === null ? t("Sem número") : `${n.numero}/${n.serie}`}
              </span>
              <span className="text-xs text-muted-foreground">{n.status}</span>
              {n.erro && <span className="text-xs text-error-fg">{n.erro}</span>}
              <span className="ml-auto flex gap-2">
                <Button size="sm" variant="ghost" asChild>
                  <a
                    href={`/api/v1/invoices/${n.id}/xml`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    XML
                  </a>
                </Button>
                <Button size="sm" variant="ghost" asChild>
                  <a
                    href={`/api/v1/invoices/${n.id}/danfe`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    DANFE
                  </a>
                </Button>
              </span>
            </li>
          ))}
          {podeEmitirNova && (
            <li className="flex flex-wrap items-center gap-2 border-t pt-2">
              <span className="text-xs text-muted-foreground">
                {t("A nota anterior foi cancelada — o pedido pode receber outra.")}
              </span>
              <Button
                size="sm"
                variant="ghost"
                className="ml-auto"
                onClick={() => void emitir()}
                disabled={emitindo}
              >
                {emitindo ? t("Enviando…") : t("Emitir nova NF-e")}
              </Button>
            </li>
          )}
        </ul>
      )}
    </Card>
  );
}

function LinhaDetalhe({ rotulo, valor }: { rotulo: string; valor: string }) {
  return (
    <div className="flex gap-3 text-sm">
      <dt className="w-36 shrink-0 text-muted-foreground">{rotulo}</dt>
      <dd className="font-medium">{valor || "—"}</dd>
    </div>
  );
}

/**
 * O número da seção, como no Mercos (1 CLIENTE · 2 REPRESENTADA · 3 PRODUTOS ·
 * 4 DETALHES DO PEDIDO). É âncora de leitura, não passo de formulário: a ficha
 * é uma página só.
 */
function TituloDaSecao({ numero, children }: { numero: number; children: React.ReactNode }) {
  return (
    <p className="flex items-center gap-2 text-xs font-semibold tracking-wide text-muted-foreground">
      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] text-foreground">
        {numero}
      </span>
      {children}
    </p>
  );
}

export function DetalheDoPedido({
  pedido: inicial,
  itens,
  contato,
  nomeVendedor,
  nomeOrganizacao,
  representada,
  podeEditar,
  podeExcluir,
  podeSincronizarMercos,
  custo,
  condicoesDePagamento = [],
}: {
  pedido: PedidoComercial;
  itens: ItemDoPedido[];
  contato: ContatoDoPedido | null;
  nomeVendedor: string | null;
  nomeOrganizacao: string;
  /** Razão social, CNPJ e telefone do emitente — o bloco 2 do Mercos. */
  representada?: {
    razaoSocial?: string | null;
    cnpj?: string | null;
    telefone?: string | null;
  };
  podeEditar: boolean;
  podeExcluir: boolean;
  /** 0297: manager+ — a rota do "Atualizar do Mercos" pede esse nível. */
  podeSincronizarMercos: boolean;
  /**
   * Custo do pedido pelo catálogo ATUAL (decisão 6). `null` para quem não vê
   * margem — o número não chega ao cliente nesse caso.
   */
  custo?: CustoDoPedido | null;
  /** Condições ATIVAS cadastradas — a ficha só oferece estas na edição. */
  condicoesDePagamento?: string[];
}) {
  const tagIdioma = useTagDeIdioma();
  const t = useT();
  const confirmar = useConfirmar();
  const router = useRouter();
  const [pedido, setPedido] = React.useState(inicial);
  /**
   * OS ITENS QUE A TELA MOSTRA.
   *
   * Eram só prop do Server Component — e por isso a ficha mentia: quando o
   * Mercos reescrevia os itens (0297), `recarregar()` trazia o pedido novo
   * (total, aviso) e a tabela continuava exibindo os produtos ANTIGOS. A nota
   * fiscal sai dos `commercial_order_items` do banco; o que a ficha mostra
   * tem que ser exatamente isso, senão quem confere antes de emitir aprova
   * uma lista que não é a que vai para a SEFAZ.
   */
  const [itensDoPedido, setItensDoPedido] = React.useState(itens);
  const [editando, setEditando] = React.useState(false);
  // Modo SEPARADO do de cima, de propósito: um "Salvar" que grava condição de
  // pagamento e itens ao mesmo tempo mistura dois PATCH de naturezas diferentes —
  // e o de itens é DELETE + INSERT + recálculo, que só faz sentido atômico.
  const [editandoItens, setEditandoItens] = React.useState(false);
  const [condicao, setCondicao] = React.useState(inicial.condicao_pagamento ?? "");
  const [endereco, setEndereco] = React.useState(inicial.endereco_entrega ?? "");
  const [transportadora, setTransportadora] = React.useState(inicial.transportadora_nome ?? "");
  // 0276 — os dois campos do bloco 4 que não existiam.
  const [rastreamento, setRastreamento] = React.useState(inicial.rastreamento ?? "");
  const [contatoNoCliente, setContatoNoCliente] = React.useState(inicial.contato_no_cliente ?? "");
  const [obs, setObs] = React.useState(inicial.observacoes ?? "");
  /**
   * 0305 — as **Informações Fiscais** do pedido: o texto que a emissão grava
   * como `informacoes_complementares` (infCpl) da NF-e. É o campo da seção de
   * detalhes dedicado à ordem de compra etc.; o `observacoes` legado continua
   * sendo a fonte do pedido quando este fica vazio.
   */
  const [informacoesFiscais, setInformacoesFiscais] = React.useState(
    inicial.informacoes_fiscais ?? "",
  );
  const [timeline, setTimeline] = React.useState<
    { acao: string; por: string; em: string }[] | null
  >(null);
  const [trocando, setTrocando] = React.useState(false);
  const [buscaCliente, setBuscaCliente] = React.useState("");
  // O que a busca de "Trocar cliente" precisa para distinguir homônimos:
  // nome/fantasia, CNPJ válido, telefone e Cidade/UF — a mesma linha de
  // segunda ordem do seletor do "Criar pedido".
  const [candidatos, setCandidatos] = React.useState<
    {
      id: string;
      fantasia?: string | null;
      display_name: string | null;
      name: string | null;
      phone_number?: string | null;
      cidade?: string | null;
      uf?: string | null;
      cnpj?: string | null;
      tipo_pessoa?: string | null;
      source_metadata?: unknown;
    }[]
  >([]);
  // O link de aprovação do orçamento. Fica na tela depois de gerado porque é o
  // que o operador precisa: copiar e colar na conversa que já está aberta. Com o
  // WhatsApp da conexão fora do ar, é o ÚNICO caminho que funciona.
  const [linkDoOrcamento, setLinkDoOrcamento] = React.useState<string | null>(null);
  // O telefone em E.164 que a rota devolve — é o que faz o `wa.me` abrir a
  // conversa com o cliente certo (sem DDI, o link disca para outro país).
  const [telefoneDoCliente, setTelefoneDoCliente] = React.useState<string | null>(null);
  const [gerandoLink, setGerandoLink] = React.useState(false);
  // A aba do WhatsApp do OPERADOR (wa.me). Quando o navegador bloqueia, o link
  // fica guardado para o botão de nova tentativa — só um clique abre de novo.
  const [whatsappPendente, setWhatsappPendente] = React.useState<string | null>(null);
  const [pdfBaixado, setPdfBaixado] = React.useState(false);
  // O modal do Mercos: mensagem editável + telefone do cliente. O anexo vai
  // pelo share sheet no celular e, no desktop, fica baixado para arrastar.
  const [modalOrcamento, setModalOrcamento] = React.useState(false);
  // Pós-orçamento não tem link: o modal abre direto no envio do PDF.
  const [envioDireto, setEnvioDireto] = React.useState(false);
  const [mensagemOrcamento, setMensagemOrcamento] = React.useState("");
  const [pdfDoOrcamento, setPdfDoOrcamento] = React.useState<{
    base64: string;
    nome: string;
  } | null>(null);
  const [motivoOrcamento, setMotivoOrcamento] = React.useState<string | null>(null);
  // Envio em um clique pela sessão da organização. `motivoSessao` é o código
  // que o servidor devolve quando NÃO enviou (sem número, sessão caída…); é
  // ele que revela a reserva manual — a tela nunca finge um envio.
  const [motivoSessao, setMotivoSessao] = React.useState<string | null>(null);
  const [reservaAberta, setReservaAberta] = React.useState(false);
  const [enviandoSessao, setEnviandoSessao] = React.useState(false);
  const [compartilhando, setCompartilhando] = React.useState(false);
  // 0297: uma revisão do Mercos em andamento (o scrape leva minutos).
  const [sincronizandoMercos, setSincronizandoMercos] = React.useState(false);

  React.useEffect(() => {
    let vivo = true;
    apiClient
      .get<{ data: { acao: string; por: string; em: string }[] }>(
        `/api/v1/commercial-orders/${inicial.id}/timeline`,
      )
      .then((l) => {
        if (vivo) setTimeline(l.data ?? []);
      })
      .catch(() => {
        if (vivo) setTimeline([]);
      });
    return () => {
      vivo = false;
    };
  }, [inicial.id]);

  /**
   * O prop do servidor ainda é a fonte quando ele muda DE VERDADE (primeira
   * renderização e o `router.refresh()` depois de salvar). A assinatura existe
   * porque o array é uma referência nova a cada render: sem ela, o efeito
   * rodaria sempre e desfaria o que o `recarregar()` acabou de aplicar.
   */
  const assinaturaDosItens = itens
    .map((i) => `${i.id}:${i.quantidade}:${i.preco_unit_cents}:${i.desconto_pct}`)
    .join("|");
  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect, react-hooks/exhaustive-deps -- sincroniza com o prop quando o conteúdo muda; a assinatura é a dependência real
    setItensDoPedido(itens);
  }, [assinaturaDosItens]);

  async function recarregar(): Promise<PedidoComercial | null> {
    try {
      const corpo = await apiClient.get<{ data: PedidoComercial & { itens: ItemDoPedido[] } }>(
        `/api/v1/commercial-orders/${inicial.id}`,
      );
      setPedido(corpo.data);
      // Os itens vêm na MESMA resposta (a rota devolve o pedido com `itens`).
      // Sem aplicar aqui, o total mudava e a lista de produtos não — que é
      // exatamente o "puxa os produtos antigos" da ficha do pedido.
      if (corpo.data.itens) setItensDoPedido(corpo.data.itens);
      return corpo.data;
    } catch (e) {
      showApiError(e);
      return null;
    }
  }

  /**
   * "Atualizar do Mercos" — o pedido que o vendedor externo mudou no ERP.
   *
   * A rota só ENFILEIRA (o Chromium e a credencial vivem no worker `mercos`);
   * a tela acompanha a execução até o fim e então recarrega a ficha. O toast
   * diz o que ACONTECEU com ESTE pedido, lido do `summary.revisao` — não um
   * "sincronizado" genérico que esconderia um bloqueio por nota emitida.
   */
  async function atualizarDoMercos() {
    setSincronizandoMercos(true);
    try {
      const enfileirado = await apiClient.post<{
        data: {
          execucao: { id: string } | null;
          jaEstavaRodando: boolean;
          pausado?: boolean;
          motivo?: string;
        };
      }>(`/api/v1/commercial-orders/${pedido.id}/mercos`, {});
      if (enfileirado.data.pausado) {
        toast.info(t(enfileirado.data.motivo ?? "Mercos pausado por decisão do dono"));
        return;
      }

      const execucaoId = enfileirado.data.execucao!.id;
      if (enfileirado.data.jaEstavaRodando) {
        toast.info(t("Já havia uma sincronização rodando. Aviso assim que ela terminar."));
      }

      const execucao = await esperarExecucaoDoMercos(execucaoId);
      if (!execucao) {
        toast.info(t("A sincronização ainda está rodando. Confira de novo em alguns minutos."));
        return;
      }

      const revisao = revisaoDoPedido(execucao.summary, pedido);
      await recarregar();
      router.refresh();

      if (revisao?.status === "atualizado") {
        toast.success(t("Pedido atualizado com os dados do Mercos."));
      } else if (revisao?.status === "sem_mudanca") {
        toast.info(t("O Mercos não tem nada diferente deste pedido."));
      } else if (revisao?.status === "bloqueado") {
        toast.error(
          revisao.motivo === "nota_emitida"
            ? t("Este pedido já tem nota emitida — o Mercos não pode reescrever os itens.")
            : t("Pedido encerrado não aceita atualização do Mercos."),
        );
      } else if (execucao.status === "error" || execucao.status === "partial") {
        toast.error(
          t("A sincronização do Mercos terminou com erro. Veja o histórico da importação."),
        );
      } else {
        toast.info(
          t("A sincronização terminou sem revisar este pedido. Tente de novo em instantes."),
        );
      }
    } catch (e) {
      showApiError(e);
    } finally {
      setSincronizandoMercos(false);
    }
  }

  /**
   * CONCLUIR NO ERP — o ato que fecha a venda e deixa o pedido pronto para a
   * expedição.
   *
   * O caminho "natural" (`aprovado → faturado → expedido → entregue`) pressupõe
   * nota e depósito. Nem toda venda passa por ali: quem vendeu e recebeu fecha a
   * venda no ERP e o pedido fica **Em aberto** — aguardando entrar numa carga.
   * O dado (`concluido`) já existia no vocabulário e no CHECK do banco; o que
   * mudou foi a tela parar de chamá-lo de "Concluído" e fingir que o fluxo
   * tinha terminado.
   *
   * As travas são as mesmas da aprovação (teto de desconto e alçada de gerente):
   * concluir também compromete a venda, e passar por cima da alçada seria um
   * atalho.
   */
  async function concluir() {
    // Concluir COMPROMETE a venda (o servidor aplica teto de desconto e alçada)
    // e não tem volta: o status só avança para faturamento/expedição. Era um
    // clique sem confirmação — o mesmo ato que a aprovação pede alçada, feito
    // sem o operador ler o que estava fechando.
    const ok = await confirmar({
      title: t("Concluir no ERP?"),
      description: t(
        "A venda é fechada no ERP e o pedido fica Em aberto, aguardando entrar numa carga. Depois disso ele só avança para faturamento, expedição ou cancelamento — não volta para orçamento ou aprovação.",
      ),
      confirmLabel: t("Concluir no ERP"),
      cancelLabel: t("Voltar"),
    });
    if (!ok) return;
    try {
      await apiClient.patch(`/api/v1/commercial-orders/${pedido.id}`, { status: "concluido" });
      toast.success(t("Venda fechada no ERP. O pedido está em aberto para a expedição."));
      await recarregar();
    } catch (e) {
      showApiError(e);
    }
  }

  /**
   * Marcar/desmarcar NF na ficha. O PATCH grava só o booleano — estoque,
   * recebível e status não mudam; o Meu Dia passa a cobrar (ou parar de
   * cobrar) a nota deste pedido.
   */
  async function alternarNf(marcar: boolean) {
    try {
      await apiClient.patch(`/api/v1/commercial-orders/${pedido.id}`, { exige_nf: marcar });
      setPedido((p) => ({ ...p, exige_nf: marcar }));
      toast.success(marcar ? t("Pedido marcado como com NF") : t("Pedido marcado como sem NF"));
    } catch (e) {
      showApiError(e);
    }
  }

  async function avancar() {
    const proximo = PROXIMO_STATUS[pedido.status as StatusDoPedido];
    if (!proximo) return;
    // Os dois avanços que NÃO têm volta pedem confirmação com a consequência:
    // faturar sai de "aprovado" e só segue adiante; entregar é o último estado.
    // Aprovar e expedir continuam em um clique — são o caminho do dia a dia e
    // o servidor já recusa o que não cabe (alçada, NF, carga).
    const consequencia =
      proximo === "faturado"
        ? {
            title: t("Faturar este pedido?"),
            description: t(
              "O status passa a Faturado e não volta para Aprovado — daqui só segue para expedição, entrega ou cancelamento. A nota fiscal é emitida em Notas, não aqui.",
            ),
            confirmLabel: t("Faturar"),
          }
        : proximo === "entregue"
          ? {
              title: t("Marcar este pedido como entregue?"),
              description: t(
                "Entregue é o último estado do pedido — não há etapa seguinte. Devolução é um fluxo da Expedição, não uma mudança de status.",
              ),
              confirmLabel: t("Marcar entregue"),
            }
          : null;
    if (consequencia) {
      const ok = await confirmar({ ...consequencia, cancelLabel: t("Voltar") });
      if (!ok) return;
    }
    try {
      await apiClient.patch(`/api/v1/commercial-orders/${pedido.id}`, { status: proximo });
      toast.success("Status atualizado");
      await recarregar();
    } catch (e) {
      showApiError(e);
    }
  }

  async function duplicar() {
    try {
      const corpo = await apiClient.post<{ data: { numero: number } | null }>(
        `/api/v1/commercial-orders/${pedido.id}/duplicar`,
        {},
      );
      const novo = corpo?.data;
      if (!novo) throw new Error(t("O servidor não devolveu o pedido duplicado."));
      toast.success(t(`Duplicado como ${numeroDoPedido(novo.numero)}`));
    } catch (e) {
      showApiError(e);
    }
  }

  async function excluir() {
    const ok = await confirmar({
      title: t(
        "Excluir este pedido? Estoque baixado volta. Com NF ou em carga, é barrado com aviso.",
      ),
      confirmLabel: t("Excluir"),
    });
    if (!ok) {
      return;
    }
    try {
      await apiClient.delete(`/api/v1/commercial-orders/${pedido.id}`);
      toast.success(t("Pedido excluído."));
      router.push("/app/pedidos");
    } catch (e) {
      showApiError(e);
    }
  }

  async function salvarDetalhes() {
    try {
      await apiClient.patch(`/api/v1/commercial-orders/${pedido.id}`, {
        condicao_pagamento: condicao.trim() || null,
        endereco_entrega: endereco.trim() || null,
        transportadora_nome: transportadora.trim() || null,
        rastreamento: rastreamento.trim() || null,
        contato_no_cliente: contatoNoCliente.trim() || null,
        informacoes_fiscais: informacoesFiscais.trim() || null,
        observacoes: obs.trim() || null,
      });
      toast.success("Detalhes salvos");
      setEditando(false);
      await recarregar();
    } catch (e) {
      showApiError(e);
    }
  }

  async function buscarClientes(termo: string) {
    setBuscaCliente(termo);
    if (termo.trim().length < 2) {
      setCandidatos([]);
      return;
    }
    try {
      const qs = new URLSearchParams({ search: termo.trim(), limit: "6" });
      const corpo = await apiClient.get<{ data: typeof candidatos }>(`/api/v1/contacts?${qs}`);
      setCandidatos(corpo.data ?? []);
    } catch (e) {
      showApiError(e);
    }
  }

  async function trocarCliente(contactId: string) {
    try {
      await apiClient.patch(`/api/v1/commercial-orders/${pedido.id}`, { contact_id: contactId });
      toast.success("Cliente trocado");
      setTrocando(false);
      setBuscaCliente("");
      setCandidatos([]);
      await recarregar();
    } catch (e) {
      showApiError(e);
    }
  }

  async function copiarLink() {
    const url = window.location.href;
    const ok = await copyToClipboard(url);
    if (ok) {
      toast.success(t("Link copiado"));
    } else {
      toast.error(t("Não foi possível copiar"));
    }
  }

  /** Baixa o PDF do orçamento com o nome que o operador vê na pasta. */
  function baixarPdfDoOrcamento(base64: string, nome: string) {
    const binario = atob(base64);
    const bytes = new Uint8Array(binario.length);
    for (let i = 0; i < binario.length; i += 1) bytes[i] = binario.charCodeAt(i);
    const blob = new Blob([bytes], { type: "application/pdf" });
    const href = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = href;
    a.download = nome;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
    // O blob pode ser revogado depois do download começar; 30 s dá folga.
    setTimeout(() => URL.revokeObjectURL(href), 30_000);
  }

  /**
   * Abre a conversa no WhatsApp DO OPERADOR e diz se o navegador bloqueou.
   *
   * `noopener` nas features faria `window.open` devolver `null` até quando a
   * aba abre — e o requisito é justamente detectar o bloqueio. Abre normal e
   * corta o vínculo com a nossa janela na mão.
   */
  function abrirWhatsAppDoOrcamento(url: string): boolean {
    const janela = window.open(url, "_blank");
    if (!janela) return false;
    janela.opener = null;
    return true;
  }

  /**
   * Gera o link de aprovação, BAIXA o PDF e abre o WhatsApp do próprio
   * operador em `wa.me` — nada sai pela sessão conectada da organização.
   *
   * O anexo é manual de propósito: WhatsApp Web não aceita anexo por URL, e
   * fingir automação aqui só criaria um envio que não aconteceu. Sem telefone,
   * a aba não abre: o link e o PDF continuam na tela para o operador.
   */
  /** O File que o share sheet do celular recebe — tipo e nome do PDF. */
  function arquivoDoOrcamento(): File | null {
    if (!pdfDoOrcamento) return null;
    const binario = atob(pdfDoOrcamento.base64);
    const bytes = new Uint8Array(binario.length);
    for (let i = 0; i < binario.length; i += 1) bytes[i] = binario.charCodeAt(i);
    return new File([bytes], pdfDoOrcamento.nome, { type: "application/pdf" });
  }

  function urlWhatsappDoOrcamento(mensagem: string, telefone: string | null): string {
    const texto = encodeURIComponent(mensagem);
    const digitos = (telefone ?? "").replace(/\D/g, "");
    // Sem telefone, a plataforma deixa escolher o contato; não é `wa.me/`.
    return digitos
      ? `https://wa.me/${digitos}?text=${texto}`
      : `https://api.whatsapp.com/send/?text=${texto}`;
  }

  async function copiarMensagemDoOrcamento() {
    const ok = await copyToClipboard(mensagemOrcamento);
    if (ok) toast.success(t("Mensagem copiada"));
    else toast.error(t("Não foi possível copiar"));
  }

  /**
   * Gera o link e abre o MODAL — não envia nada por conta própria.
   *
   * O texto sai do textarea e o telefone é o do cliente; quem decide enviar é
   * o operador, num clique. O PDF é baixado aqui para o "Baixar PDF" e para o
   * share do celular.
   */
  async function gerarLinkDoOrcamento() {
    setGerandoLink(true);
    setEnvioDireto(false);
    setWhatsappPendente(null);
    setMotivoOrcamento(null);
    setMotivoSessao(null);
    setReservaAberta(false);
    try {
      const corpo = await apiClient.post<{
        data: {
          url: string;
          numero: number;
          nome_empresa: string;
          telefone: string | null;
          pdf_base64: string;
          pdf_nome: string;
          motivo: string | null;
        };
      }>(`/api/v1/commercial-orders/${pedido.id}/orcamento`, {});
      setLinkDoOrcamento(corpo.data.url);
      setTelefoneDoCliente(corpo.data.telefone);
      setPdfDoOrcamento({ base64: corpo.data.pdf_base64, nome: corpo.data.pdf_nome });
      setMensagemOrcamento(
        legendaDoEnvio({
          tipo: "orcamento",
          numero: corpo.data.numero,
          comPdf: true,
          url: corpo.data.url,
        }),
      );
      setModalOrcamento(true);
    } catch (e) {
      showApiError(e);
    } finally {
      setGerandoLink(false);
    }
  }

  /**
   * O ENVIO PRINCIPAL: um clique, pela sessão da organização.
   *
   * O servidor manda o PDF como DOCUMENTO pelo número configurado e a conversa
   * aparece no inbox. A tela NÃO finge: `enviado:false` traz o motivo exato e
   * só então a reserva manual aparece. Nada aqui fala com o canal nem cria conversa.
   */
  async function enviarPdfPelaSessao() {
    setEnviandoSessao(true);
    setMotivoSessao(null);
    setMotivoOrcamento(null);
    setWhatsappPendente(null);
    setReservaAberta(false);
    try {
      const corpo = await apiClient.post<{
        data: {
          enviado?: boolean;
          motivo?: string | null;
          telefone?: string | null;
          pdf_base64?: string;
          pdf_nome?: string;
          url?: string;
        };
      }>(`/api/v1/commercial-orders/${pedido.id}/orcamento`, {
        enviar: true,
        mensagem: mensagemOrcamento,
      });
      if (corpo.data.telefone !== undefined) setTelefoneDoCliente(corpo.data.telefone);
      if (corpo.data.pdf_base64 && corpo.data.pdf_nome) {
        setPdfDoOrcamento({ base64: corpo.data.pdf_base64, nome: corpo.data.pdf_nome });
      }
      if (corpo.data.url) setLinkDoOrcamento(corpo.data.url);
      if (corpo.data.enviado === true) {
        toast.success(t("PDF enviado"));
        setModalOrcamento(false);
        return;
      }
      setMotivoSessao(corpo.data.motivo ?? "falha_envio");
      setReservaAberta(true);
    } catch (e) {
      showApiError(e);
      setMotivoSessao("falha_envio");
      setReservaAberta(true);
    } finally {
      setEnviandoSessao(false);
    }
  }

  /** Celular/tablet: toque + ponteiro grosso. Desktop, inclusive Safari, não. */
  function dispositivoDeToque(): boolean {
    if (typeof navigator === "undefined" || typeof window === "undefined") return false;
    const temToque = navigator.maxTouchPoints > 0;
    const ponteiroGrosso =
      typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
    return temToque && ponteiroGrosso;
  }

  /**
   * A RESERVA MANUAL — só aparece quando o envio pela sessão não foi possível.
   *
   * No CELULAR/TABLET, o share sheet leva o File de verdade. No DESKTOP
   * (inclusive Safari do macOS, onde `canShare({files})` é true), baixa o PDF e
   * abre o `wa.me` — WhatsApp Web não aceita anexo por URL, então a tela diz
   * para arrastar o arquivo. Sem telefone, nada abre sozinho.
   */
  async function compartilharPdfManualmente() {
    if (!pdfDoOrcamento) return;
    setCompartilhando(true);
    setMotivoOrcamento(null);
    setWhatsappPendente(null);
    try {
      const arquivo = arquivoDoOrcamento();
      // Sem telefone não há conversa para abrir: baixa e deixa a mensagem
      // copiável, sem abrir o share sheet nem o wa.me.
      if (!telefoneDoCliente) {
        baixarPdfDoOrcamento(pdfDoOrcamento.base64, pdfDoOrcamento.nome);
        setPdfBaixado(true);
        setMotivoOrcamento("sem_telefone");
        return;
      }
      if (dispositivoDeToque() && arquivo) {
        let podeCompartilhar = false;
        try {
          podeCompartilhar =
            typeof navigator.canShare === "function" &&
            typeof navigator.share === "function" &&
            navigator.canShare({ files: [arquivo] });
        } catch {
          podeCompartilhar = false;
        }
        if (podeCompartilhar) {
          try {
            await navigator.share({ files: [arquivo], text: mensagemOrcamento });
            toast.success(t("PDF compartilhado. Escolha o WhatsApp e o contato."));
            setModalOrcamento(false);
            return;
          } catch (erro) {
            // Cancelar o share sheet não é falha: a pessoa desistiu de propósito.
            if ((erro as Error)?.name === "AbortError") return;
          }
        }
      }

      baixarPdfDoOrcamento(pdfDoOrcamento.base64, pdfDoOrcamento.nome);
      setPdfBaixado(true);
      const url = urlWhatsappDoOrcamento(mensagemOrcamento, telefoneDoCliente);
      if (!abrirWhatsAppDoOrcamento(url)) {
        setWhatsappPendente(url);
        setMotivoOrcamento("popup_bloqueado");
        return;
      }
      toast.success(t("PDF baixado — arraste o arquivo para a conversa do WhatsApp."));
      setModalOrcamento(false);
    } finally {
      setCompartilhando(false);
    }
  }

  /**
   * UM BOTÃO, DOIS CAMINHOS — escolhidos pelo STATUS, num lugar só.
   *
   * Rascunho/em análise ainda têm link de aprovação: gera o link e o PDF.
   * Aprovado/faturado/concluído/expedido/entregue já saíram do orçamento: o
   * servidor não assina mais token, só envia o PDF. Cancelado não tem ação.
   * O botão do cabeçalho e o item do menu chamam ESTA função.
   */
  async function abrirEnvioDoOrcamento() {
    const status = pedido.status as StatusDoPedido;
    if (status === "rascunho" || status === "em_analise") {
      await gerarLinkDoOrcamento();
      return;
    }
    if (!POS_ORCAMENTO.includes(status)) return;
    setEnvioDireto(true);
    setLinkDoOrcamento(null);
    setPdfDoOrcamento(null);
    setTelefoneDoCliente(contato?.fone ?? null);
    setMensagemOrcamento(legendaDoEnvio({ tipo: "pedido", numero: pedido.numero, comPdf: true }));
    setWhatsappPendente(null);
    setMotivoOrcamento(null);
    setMotivoSessao(null);
    setReservaAberta(false);
    setModalOrcamento(true);
  }

  function textoDoMotivoSessao(motivo: string | null): string | null {
    if (motivo === "sem_numero_configurado") {
      return t(
        "Nenhum número configurado para enviar o PDF em um clique. Configure em Ajustes ou use o envio manual.",
      );
    }
    if (motivo === "sem_sessao") {
      return t(
        "O número configurado não existe mais. Use o envio manual ou configure outro número.",
      );
    }
    if (motivo === "sessao_caida") {
      return t(
        "O número configurado está desconectado. Reconecte em Conexões ou use o envio manual.",
      );
    }
    if (motivo === "sem_cliente") {
      return t("O pedido não tem cliente vinculado — o PDF está disponível para baixar.");
    }
    if (motivo === "sem_telefone") {
      return t("O cliente não tem telefone no cadastro — baixe o PDF e copie a mensagem.");
    }
    if (motivo === "falha_documento") {
      return t("Não foi possível gerar o PDF para o envio. Use o envio manual.");
    }
    if (motivo === "falha_envio") {
      return t("O WhatsApp não confirmou o envio. Use o envio manual.");
    }
    return motivo ? t("Não foi possível enviar pela sessão. Use o envio manual.") : null;
  }

  function textoDoMotivoOrcamento(motivo: string | null): string | null {
    if (motivo === "sem_telefone") {
      return t(
        "Cliente sem telefone no cadastro — o PDF foi baixado e a mensagem pode ser copiada.",
      );
    }
    if (motivo === "sem_cliente") {
      return t("Pedido sem cliente vinculado — o PDF foi baixado e a mensagem pode ser copiada.");
    }
    if (motivo === "popup_bloqueado") {
      return t("O navegador bloqueou a nova aba. Use Abrir WhatsApp para tentar de novo.");
    }
    if (motivo === "falha_pdf") {
      return t("Não foi possível gerar o PDF. Tente de novo.");
    }
    return null;
  }

  async function copiarLinkDoOrcamento() {
    if (!linkDoOrcamento) return;
    const ok = await copyToClipboard(linkDoOrcamento);
    if (ok) {
      toast.success(t("Link copiado"));
    } else {
      toast.error(t("Não foi possível copiar"));
    }
  }

  const resumoWhats = `${numeroDoPedido(pedido.numero)} — ${pedido.cliente_nome} — ${comoMoeda(pedido.total_cents, pedido.moeda)}`;

  /**
   * O WHATSAPP VAI PARA O NÚMERO DO CLIENTE, não para "escolha um contato".
   *
   * O item de menu abria `wa.me/?text=` — o WhatsApp pedia para escolher
   * alguém, mesmo com o telefone do cliente no cadastro (reclamado em
   * 25/11/2026: "essa opção envia para o número do cadastro do cliente").
   * Com telefone, o destino já vai na URL; sem telefone, cai no comportamento
   * antigo e a tela diz POR QUE não deu para abrir direto.
   */
  // O texto que acompanha o link quando o operador manda pelo próprio aparelho.
  const mensagemDoOrcamento = linkDoOrcamento
    ? `${numeroDoPedido(pedido.numero)} — ${pedido.cliente_nome}\nTotal: ${comoMoeda(pedido.total_cents, pedido.moeda)}\nAprove por aqui: ${linkDoOrcamento}`
    : "";
  const qtdTotal = itensDoPedido.reduce((a, i) => a + i.quantidade, 0);
  const proximo = PROXIMO_STATUS[pedido.status as StatusDoPedido];
  const statusAtual = pedido.status as StatusDoPedido;
  const POS_ORCAMENTO: StatusDoPedido[] = [
    "aprovado",
    "faturado",
    "concluido",
    "expedido",
    "entregue",
  ];
  const podeEnviarWhats = statusAtual !== "cancelado";

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4 sm:p-6">
      {/* Cabeçalho canônico: número no título, ações no slot (molde de
          compras/[id]). A pill do status fica numa linha própria logo abaixo —
          mesmo arranjo do Mercos (número + pill), sem Card de chroma. */}
      <NexusPageHeader
        title={numeroDoPedido(pedido.numero)}
        subtitle={
          numeroMercosEhReferencia(pedido.numero, pedido.numero_mercos)
            ? `Mercos ${pedido.numero_mercos}`
            : undefined
        }
        navigation={
          <Link href="/app/pedidos" className="underline underline-offset-4 hover:text-text">
            {t("← Pedidos")}
          </Link>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            {podeEditar && statusAtual === "concluido" && (
              <Button size="sm" asChild data-testid="incluir-na-expedicao">
                <Link href={`/app/expedicao/nova?q=${pedido.numero}`}>
                  {t("Incluir na expedição")}
                </Link>
              </Button>
            )}
            {podeEditar && proximo && (
              <Button size="sm" onClick={() => void avancar()}>
                {t(ROTULO_ACAO_AVANCAR[pedido.status as StatusDoPedido] ?? "Avançar")}
              </Button>
            )}
            {podeEditar && PODE_CONCLUIR.includes(pedido.status as StatusDoPedido) && (
              <Button size="sm" variant="outline" onClick={() => void concluir()}>
                {t("Concluir no ERP")}
              </Button>
            )}
            {/* O ENVIO NO DIA A DIA FICA NA BARRA: manda no WhatsApp do
                CLIENTE, com o telefone do cadastro. Sem telefone, o botão
                continua abrindo o WhatsApp e o `title` diz o que falta — em vez
                de esconder a ação e deixar o operador procurando. */}
            {podeEnviarWhats && (
              <Button
                size="sm"
                variant="outline"
                disabled={gerandoLink || enviandoSessao}
                onClick={() => void abrirEnvioDoOrcamento()}
                data-testid="enviar-orcamento"
                title={
                  POS_ORCAMENTO.includes(statusAtual)
                    ? t("Enviar o PDF do pedido pelo WhatsApp")
                    : contato?.fone
                      ? t(`Gerar o PDF e abrir o WhatsApp ${contato.fone}`)
                      : t("Cliente sem telefone no cadastro — o PDF e o link continuam na tela")
                }
              >
                {gerandoLink ? t("Gerando PDF…") : t("Enviar por WhatsApp")}
              </Button>
            )}
            <Button size="sm" variant="outline" asChild>
              <Link
                href={`/api/v1/commercial-orders/${pedido.id}/pdf`}
                target="_blank"
                rel="noopener noreferrer"
              >
                {t("Visualizar")}
              </Link>
            </Button>
            {/* O QUE SE USA DE VEZ EM QUANDO SAI DA FRENTE.
                Medido no build de produção em 19/11/2026: com oito botões, a
                barra de ações ocupava 964 px dos 976 disponíveis e o `<h1>`
                ficava com 12 px — o número do pedido aparecia por baixo dos
                botões. Aqui ficam as ações do dia a dia (avançar, concluir,
                visualizar) e o resto entra no menu, como no Mercos. */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outline">
                  {t("Mais opções")}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {podeEditar && (pedido.status === "rascunho" || pedido.status === "em_analise") && (
                  <DropdownMenuItem
                    disabled={gerandoLink}
                    onSelect={() => void abrirEnvioDoOrcamento()}
                  >
                    {gerandoLink ? t("Gerando link…") : t("Orçamento com aprovação")}
                  </DropdownMenuItem>
                )}
                {podeEditar && POS_ORCAMENTO.includes(statusAtual) && (
                  <DropdownMenuItem
                    disabled={gerandoLink || enviandoSessao}
                    onSelect={() => void abrirEnvioDoOrcamento()}
                  >
                    {t("Enviar PDF por WhatsApp")}
                  </DropdownMenuItem>
                )}
                {contato?.email && (
                  <DropdownMenuItem asChild>
                    <a href={`mailto:${contato.email}?subject=${encodeURIComponent(resumoWhats)}`}>
                      {t("Enviar por e-mail")}
                    </a>
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onSelect={copiarLink}>
                  {t("Copiar link do pedido no Portal")}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild>
                  <Link href={`/app/pedidos/imprimir?ids=${pedido.id}`}>
                    {t("Imprimir pedido")}
                  </Link>
                </DropdownMenuItem>
                {/* 0297: pedido importado do Mercos que mudou LÁ depois de já
                    estar aqui. A sincronização automática cobre a janela
                    recente; este item existe para o caso pontual e para o
                    pedido antigo, que o corte por número nunca revisita. */}
                {pedido.origem === "mercos" &&
                  podeSincronizarMercos &&
                  pedido.status !== "entregue" &&
                  pedido.status !== "cancelado" && (
                    <DropdownMenuItem
                      disabled={sincronizandoMercos}
                      onSelect={() => void atualizarDoMercos()}
                    >
                      {sincronizandoMercos ? t("Atualizando do Mercos…") : t("Atualizar do Mercos")}
                    </DropdownMenuItem>
                  )}
                {podeEditar && (
                  <DropdownMenuItem onSelect={() => void duplicar()}>
                    {t("Duplicar")}
                  </DropdownMenuItem>
                )}
                {podeExcluir && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem className="text-destructive" onSelect={() => void excluir()}>
                      {t("Excluir pedido")}
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        }
      />

      <div className="flex flex-wrap items-center gap-3">
        <PillDoStatus status={pedido.status as StatusDoPedido} />
        {/* "Em aberto" é o rótulo de AÇÃO, não apaga de onde veio o dado. */}
        {statusAtual === "concluido" && (
          <span className="text-xs text-muted-foreground">
            {pedido.origem === "mercos" ? t("Concluído no Mercos") : t("Concluído no ERP")}
          </span>
        )}
        <SeloMercos numeroMercos={pedido.numero_mercos} />
      </div>

      {/* 0297: o pedido mudou no Mercos DEPOIS de já estar aqui. O aviso é o
          que faz alguém conferir a carga antes de sair: "cliente X→Y, 3→4
          itens" não é curiosidade, é romaneio errado esperando acontecer. */}
      {pedido.origem === "mercos" && pedido.mercos_ultima_mudanca && (
        <div className="rounded-xl border border-amber-300 bg-amber-50/60 p-3 text-sm dark:border-amber-500/40 dark:bg-amber-500/10">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="font-medium">
              {t("Este pedido mudou no Mercos em")}{" "}
              {new Date(pedido.mercos_ultima_mudanca.em).toLocaleString(tagIdioma)}
            </p>
            {pedido.mercos_sincronizado_em && (
              <p className="text-xs text-muted-foreground">
                {t("Revisado em")}{" "}
                {new Date(pedido.mercos_sincronizado_em).toLocaleString(tagIdioma)}
              </p>
            )}
          </div>
          <ul className="mt-2 space-y-1">
            {pedido.mercos_ultima_mudanca.campos.map((m, i) => (
              <li key={`${m.campo}-${i}`} className="text-xs">
                <span className="font-medium">{t(ROTULO_DA_MUDANCA[m.campo] ?? m.campo)}</span>
                {": "}
                {valorDaMudanca(m.campo, m.de, pedido.moeda)}
                {" → "}
                <span className="font-medium">{valorDaMudanca(m.campo, m.para, pedido.moeda)}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted-foreground">
            {t(
              "Se este pedido já estava numa carga, a expedição foi marcada para reconferir — nada saiu da carga sozinho.",
            )}
          </p>
        </div>
      )}

      <Dialog open={modalOrcamento} onOpenChange={setModalOrcamento}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("Enviar por WhatsApp")}</DialogTitle>
            <DialogDescription>
              {t(
                "O PDF sai pelo número configurado da organização, como documento, e a conversa aparece no inbox. Se o envio não estiver disponível, use o compartilhamento manual.",
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <label
              className="block text-xs font-medium text-muted-foreground"
              htmlFor="orcamento-mensagem"
            >
              {t("Mensagem")}
            </label>
            <Textarea
              id="orcamento-mensagem"
              data-testid="orcamento-mensagem"
              value={mensagemOrcamento}
              onChange={(e) => setMensagemOrcamento(e.target.value)}
              rows={5}
            />
            <div className="space-y-1.5">
              <label
                className="block text-xs font-medium text-muted-foreground"
                htmlFor="orcamento-telefone"
              >
                {t("Telefone do cliente")}
              </label>
              {/* O destino é o telefone NORMALIZADO que a rota devolve (hoje
                  uma opção). Não há digitação de número novo nesta rodada. */}
              <select
                id="orcamento-telefone"
                data-testid="orcamento-telefone"
                className="h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm text-text disabled:opacity-60"
                value={telefoneDoCliente ?? ""}
                onChange={(e) => setTelefoneDoCliente(e.target.value || null)}
                disabled={!telefoneDoCliente}
              >
                {telefoneDoCliente ? (
                  <option value={telefoneDoCliente}>{telefoneDoCliente}</option>
                ) : (
                  <option value="">{t("Sem telefone no cadastro")}</option>
                )}
              </select>
              {!telefoneDoCliente && (
                <p className="text-xs text-muted-foreground">
                  {t("Sem telefone, nada abre sozinho: baixe o PDF e copie a mensagem.")}
                </p>
              )}
            </div>
            {motivoSessao && (
              <p
                className="rounded-lg border border-warning/40 bg-warning-bg px-3 py-2 text-xs text-warning-fg"
                role="alert"
                data-testid="orcamento-motivo-sessao"
                data-motivo={motivoSessao}
              >
                {textoDoMotivoSessao(motivoSessao)}
              </p>
            )}
            {textoDoMotivoOrcamento(motivoOrcamento) && (
              <p className="text-xs text-warning-fg" role="alert" data-testid="orcamento-motivo">
                {textoDoMotivoOrcamento(motivoOrcamento)}
              </p>
            )}
            {whatsappPendente && (
              <p
                className="text-xs text-warning-fg"
                role="alert"
                data-testid="orcamento-popup-bloqueado"
              >
                {t("O navegador bloqueou a nova aba. Use o botão Abrir WhatsApp.")}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                onClick={() => void enviarPdfPelaSessao()}
                disabled={enviandoSessao || (!envioDireto && !pdfDoOrcamento)}
                data-testid="orcamento-enviar"
              >
                {enviandoSessao ? t("Enviando…") : t("Enviar PDF do pedido por WhatsApp")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={!pdfDoOrcamento}
                onClick={() =>
                  pdfDoOrcamento && baixarPdfDoOrcamento(pdfDoOrcamento.base64, pdfDoOrcamento.nome)
                }
              >
                {t("Baixar PDF")}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => void copiarMensagemDoOrcamento()}>
                {t("Copiar mensagem")}
              </Button>
              {whatsappPendente && (
                <Button size="sm" variant="outline" asChild>
                  <a href={whatsappPendente} target="_blank" rel="noopener noreferrer">
                    {t("Abrir WhatsApp")}
                  </a>
                </Button>
              )}
              {!telefoneDoCliente && (
                <Button size="sm" variant="outline" asChild>
                  <a
                    href={urlWhatsappDoOrcamento(mensagemOrcamento, null)}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {t("Escolher contato no WhatsApp")}
                  </a>
                </Button>
              )}
            </div>
            {reservaAberta && (
              <div
                className="space-y-2 rounded-lg border border-warning/40 bg-warning-bg p-3"
                data-testid="orcamento-reserva"
              >
                <p className="text-xs font-medium text-warning-fg">{t("Envio manual")}</p>
                <p className="text-xs text-warning-fg">
                  {t(
                    "O envio pela sessão não aconteceu. No celular, o PDF vai pelo compartilhamento; no computador, ele é baixado e a conversa abre para você arrastar o arquivo.",
                  )}
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void compartilharPdfManualmente()}
                  disabled={compartilhando || !pdfDoOrcamento}
                  data-testid="orcamento-enviar-manual"
                >
                  {compartilhando ? t("Preparando…") : t("Enviar manualmente")}
                </Button>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button size="sm" variant="ghost" onClick={() => setModalOrcamento(false)}>
              {t("Cancelar")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* O LINK DE APROVAÇÃO fica na tela depois de gerado: com o WhatsApp da
          conexão fora do ar, copiar e colar na conversa é o caminho que
          funciona — e é o que o operador faz de verdade. */}
      {linkDoOrcamento && (
        <div className="rounded-xl border bg-muted/30 p-3 text-sm">
          <p className="font-medium">{t("Link de aprovação do orçamento")}</p>
          <p className="mt-1 text-xs break-all text-muted-foreground">{linkDoOrcamento}</p>
          {pdfBaixado && (
            <p className="mt-2 text-xs text-muted-foreground" data-testid="orcamento-pdf-aviso">
              {t("PDF baixado — arraste o arquivo para a conversa do WhatsApp.")}
            </p>
          )}
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => void copiarLinkDoOrcamento()}>
              {t("Copiar link")}
            </Button>
            {telefoneDoCliente && (
              <Button size="sm" variant="outline" asChild>
                <a
                  href={`https://wa.me/${telefoneDoCliente.replace(/\D/g, "")}?text=${encodeURIComponent(mensagemDoOrcamento)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {t("Abrir conversa do cliente")}
                </a>
              </Button>
            )}
            <Button size="sm" variant="ghost" asChild>
              <a href={linkDoOrcamento} target="_blank" rel="noopener noreferrer">
                {t("Ver como o cliente vê")}
              </a>
            </Button>
          </div>
        </div>
      )}

      {/* CLIENTE */}
      <Card className="hover-raise space-y-2 p-4">
        <TituloDaSecao numero={1}>{t("CLIENTE")}</TituloDaSecao>
        <p className="font-medium">
          {contato ? (
            <Link href={`/app/contacts/${contato.id}`} className="underline underline-offset-4">
              {pedido.cliente_nome}
            </Link>
          ) : (
            pedido.cliente_nome
          )}
          {pedido.cliente_documento && (
            <span className="text-muted-foreground"> — {pedido.cliente_documento}</span>
          )}
        </p>
        {contato?.fone && <p className="text-sm">{contato.fone}</p>}
        {contato?.email && <p className="text-sm">{contato.email}</p>}
        {(contato?.cidade || contato?.uf) && (
          <p className="text-sm text-muted-foreground">
            {[contato.cidade, contato.uf].filter(Boolean).join(", ")}
          </p>
        )}
        {podeEditar &&
          (trocando ? (
            <div className="space-y-2 pt-1">
              <Input
                value={buscaCliente}
                onChange={(e) => void buscarClientes(e.target.value)}
                placeholder={t("Buscar cliente por nome, telefone ou documento…")}
              />
              {candidatos.length > 0 && (
                <ul className="divide-y rounded-2xl border bg-background">
                  {candidatos.map((c) => {
                    // Nome na 1ª linha; CNPJ válido de 14 dígitos (nunca CPF),
                    // telefone e Cidade/UF na 2ª, só com o que existe.
                    const nome = nomeDeExibicao(c, t);
                    const cnpj = cnpjFormatadoDoCadastro(c);
                    const cnpjRotulo = cnpj ? `CNPJ ${cnpj}` : null;
                    const municipio = municipioDoContato(c);
                    const secundaria = [cnpjRotulo, c.phone_number, municipio]
                      .filter(Boolean)
                      .join(" · ");
                    return (
                      <li key={c.id}>
                        <button
                          type="button"
                          className="flex w-full flex-col items-start gap-0.5 px-3 py-2 text-left text-sm hover:bg-accent"
                          onClick={() => void trocarCliente(c.id)}
                          aria-label={[nome, cnpjRotulo, c.phone_number, municipio]
                            .filter(Boolean)
                            .join(" — ")}
                        >
                          <span>{nome}</span>
                          {secundaria && (
                            <span className="text-xs text-muted-foreground">{secundaria}</span>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              <Button size="sm" variant="outline" onClick={() => setTrocando(false)}>
                {t("Cancelar")}
              </Button>
            </div>
          ) : (
            <Button size="sm" variant="outline" onClick={() => setTrocando(true)}>
              {t("Trocar cliente")}
            </Button>
          ))}
      </Card>

      {/* ORGANIZAÇÃO (a "representada" do Mercos). */}
      {nomeOrganizacao && (
        <Card className="hover-raise space-y-1 p-4">
          <TituloDaSecao numero={2}>{t("REPRESENTADA")}</TituloDaSecao>
          <p className="text-sm">
            <span className="font-medium text-accent-ink">{nomeOrganizacao}</span>
            {(() => {
              const linha = [representada?.razaoSocial, representada?.cnpj]
                .filter((v): v is string => Boolean(v && v.trim()))
                .join(" - ");
              return linha ? <span className="text-muted-foreground"> - {linha}</span> : null;
            })()}
          </p>
          {representada?.telefone && (
            <p className="text-sm text-muted-foreground">{representada.telefone}</p>
          )}
        </Card>
      )}

      {/* PRODUTOS */}
      <Card className="hover-raise p-4">
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <TituloDaSecao numero={3}>{t("PRODUTOS")}</TituloDaSecao>
          {/* O botão fica aqui, e não no cabeçalho, porque é o que ele
              funciona: a lista de itens. Colocá-lo longe da tabela faria o
              usuário procurar onde mexer nos produtos de um pedido que já está
              pronto — que é exatamente a dúvida que ele tem. */}
          {podeEditar && !editandoItens && (
            <Button
              size="sm"
              variant="outline"
              className="ml-auto"
              onClick={() => {
                // "Editar pedido" abre AS DUAS superfícies: a de itens (aqui)
                // e a de detalhes (mais abaixo). Os dois "Salvar" continuam
                // separados de propósito — o PATCH de itens é DELETE+INSERT com
                // recálculo atômico e o de detalhes é outro PATCH; juntá-los
                // num único botão criaria um save parcial com total velho.
                setEditandoItens(true);
                setEditando(true);
              }}
            >
              {t("Editar pedido")}
            </Button>
          )}
        </div>
        {itensDoPedido.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("Sem itens.")}</p>
        ) : (
          <div className="overflow-x-auto rounded-3xl border">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  <TableHead>{t("Foto")}</TableHead>
                  <TableHead>{t("Código")}</TableHead>
                  <TableHead>{t("Descrição")}</TableHead>
                  <TableHead className="text-right">{t("Qtde.")}</TableHead>
                  <TableHead className="text-right">{t("Preço Tab.")}</TableHead>
                  <TableHead className="text-right">{t("Desc. Acrés.")}</TableHead>
                  <TableHead className="text-right">{t("Preço Líq.")}</TableHead>
                  <TableHead className="text-right">{t("Subtotal")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {itensDoPedido.map((it) => (
                  <TableRow key={it.id}>
                    <TableCell>
                      {it.product_id ? (
                        <FotosDoProduto productId={it.product_id} podeEditar={false} />
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {it.produto_codigo || "—"}
                    </TableCell>
                    <TableCell className="font-medium">{it.produto_nome}</TableCell>
                    <TableCell className="text-right tabular-nums">{it.quantidade}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {comoMoeda(it.preco_unit_cents, pedido.moeda)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {Number(it.desconto_pct) > 0 ? `${Number(it.desconto_pct)} %` : "—"}
                    </TableCell>
                    {/* Preço Líq. é o unitário JÁ descontado; Subtotal é ele ×
                        quantidade. Sem a coluna, o desconto só aparecia no
                        total, e conferir "quanto ficou a unidade" exigia conta. */}
                    <TableCell className="text-right tabular-nums">
                      {comoMoeda(
                        Math.round(it.preco_unit_cents * (1 - Number(it.desconto_pct) / 100)),
                        pedido.moeda,
                      )}
                    </TableCell>
                    <TableCell className="text-right font-medium tabular-nums">
                      {comoMoeda(it.subtotal_cents, pedido.moeda)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <div className="mt-3 flex flex-wrap gap-6 border-t pt-3 text-sm">
          <p>
            <span className="text-muted-foreground">{t("Itens no pedido")}: </span>
            <strong>{itensDoPedido.length}</strong>
          </p>
          <p>
            <span className="text-muted-foreground">{t("Quantidade total")}: </span>
            <strong>{qtdTotal}</strong>
          </p>
          {custo ? (
            <>
              <p
                title={t("Custo atual do catálogo — o item do pedido não guarda o custo da época.")}
              >
                <span className="text-muted-foreground">{t("Custo (catálogo atual)")}: </span>
                <strong className="tabular-nums">
                  {comoMoeda(custo.totalCents, pedido.moeda)}
                </strong>
                {custo.semCusto > 0 ? (
                  <span className="text-muted-foreground">
                    {" "}
                    · {custo.semCusto}{" "}
                    {custo.semCusto === 1 ? t("item sem custo") : t("itens sem custo")}
                  </span>
                ) : null}
              </p>
              <p>
                <span className="text-muted-foreground">{t("Margem")}: </span>
                <strong className="tabular-nums">
                  {comoMoeda(margemDoPedido(pedido.total_cents, custo).valorCents, pedido.moeda)}
                </strong>
                {(() => {
                  const pct = margemDoPedido(pedido.total_cents, custo).pct;
                  return pct === null ? null : (
                    <span className="text-muted-foreground"> ({pct.toFixed(1)}%)</span>
                  );
                })()}
              </p>
            </>
          ) : null}
          <p className="ml-auto text-base">
            <span className="text-muted-foreground">{t("Valor total")}: </span>
            <strong className="tabular-nums">{comoMoeda(pedido.total_cents, pedido.moeda)}</strong>
          </p>
        </div>
      </Card>

      {editandoItens && podeEditar && (
        <EditorDeItens
          pedido={pedido}
          itens={itensDoPedido}
          aoCancelar={() => setEditandoItens(false)}
          aoSalvar={async () => {
            await recarregar();
            // `recarregar()` já aplica o pedido E os itens na tela; o
            // `refresh` continua aqui pelo que só o servidor sabe (contato,
            // vendedor, fotos). A tabela não depende mais dele.
            router.refresh();
            setEditandoItens(false);
          }}
        />
      )}

      {/* DETALHES DO PEDIDO */}
      <Card className="hover-raise space-y-4 p-4">
        <TituloDaSecao numero={4}>{t("DETALHES DO PEDIDO")}</TituloDaSecao>
        <dl className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          <LinhaDetalhe
            rotulo={t("Nº do pedido")}
            valor={rotuloNumeroDoPedido(pedido.numero, pedido.numero_mercos)}
          />
          <LinhaDetalhe
            rotulo={t("Data da emissão")}
            valor={new Date(pedido.created_at).toLocaleDateString(tagIdioma)}
          />
          <LinhaDetalhe
            rotulo={t("Vendedor")}
            valor={nomeVendedor ?? (pedido.vendedor_user_id ?? "").slice(0, 8) ?? "—"}
          />
          <LinhaDetalhe rotulo={t("Cond. de pagamento")} valor={pedido.condicao_pagamento ?? ""} />
          {/* O pedido importado do Mercos não traz endereço próprio: o destino
              É o endereço principal do cliente. A ficha mostrava vazio e
              parecia pedido sem endereço, embora o papel e a carga já
              mostrassem o do cadastro. Mesma precedência dos outros lugares:
              escrito no pedido vence, cadastro cobre a ausência. */}
          <LinhaDetalhe
            rotulo={t("End. de entrega")}
            valor={pedido.endereco_entrega?.trim() || contato?.endereco || ""}
          />
          <LinhaDetalhe rotulo={t("Transportadora")} valor={pedido.transportadora_nome ?? ""} />
          <LinhaDetalhe
            rotulo={t("Valor do frete")}
            valor={pedido.frete_cents > 0 ? comoMoeda(pedido.frete_cents, pedido.moeda) : ""}
          />
          <LinhaDetalhe rotulo={t("Rastreamento")} valor={pedido.rastreamento ?? ""} />
          <LinhaDetalhe rotulo={t("Contato no cliente")} valor={pedido.contato_no_cliente ?? ""} />
          <LinhaDetalhe rotulo={t("Origem")} valor={pedido.origem} />
          <LinhaDetalhe
            rotulo={t("Atualizado em")}
            valor={new Date(pedido.updated_at).toLocaleDateString(tagIdioma)}
          />
          {pedido.origem === "mercos" && (
            <LinhaDetalhe
              rotulo={t("Revisado no Mercos")}
              valor={
                pedido.mercos_sincronizado_em
                  ? new Date(pedido.mercos_sincronizado_em).toLocaleString(tagIdioma)
                  : ""
              }
            />
          )}
          {pedido.origem === "mercos" && pedido.mercos_observacoes && (
            // Texto do ERP, só leitura. Não confundir com "Informações
            // adicionais" do CRM, editável logo abaixo e que vai para a nota.
            <LinhaDetalhe rotulo={t("Observações do Mercos")} valor={pedido.mercos_observacoes} />
          )}
        </dl>
        {!(pedido.endereco_entrega?.trim() || contato?.endereco) && (
          // O pedido ENTRA mesmo sem endereço (regra do import); a falta é
          // pendência visível, não ausência silenciosa. O gate da carga
          // continua nomeando o campo que falta.
          <p
            role="alert"
            className="rounded-lg border border-warning/40 bg-warning-bg px-3 py-2 text-xs text-warning-fg"
          >
            {t(
              "Endereço de entrega incompleto: o pedido pode ser faturado, mas não embarcado até completar o cadastro do cliente.",
            )}
          </p>
        )}
        {(pedido.informacoes_fiscais || pedido.observacoes || pedido.obs_interna) && (
          <div className="space-y-1 text-sm">
            {pedido.informacoes_fiscais && (
              <p>
                <span className="text-muted-foreground">{t("Informações Fiscais")}: </span>
                {pedido.informacoes_fiscais}
              </p>
            )}
            {pedido.observacoes && (
              <p className="whitespace-pre-line">
                <span className="text-muted-foreground">{t("Observação")}: </span>
                {pedido.observacoes}
              </p>
            )}
            {pedido.obs_interna && (
              <p>
                <span className="text-muted-foreground">{t("Interna")}: </span>
                {pedido.obs_interna}
              </p>
            )}
          </div>
        )}
        {podeEditar &&
          (editando ? (
            <div className="grid gap-2 sm:grid-cols-2">
              <select
                aria-label={t("Condição de pagamento")}
                className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm"
                value={condicao}
                onChange={(e) => setCondicao(e.target.value)}
              >
                <option value="">{t("Sem condição")}</option>
                {condicoesDePagamento.map((nome) => (
                  <option key={nome} value={nome}>
                    {nome}
                  </option>
                ))}
                {/* Pedido antigo com texto livre: mostra o valor gravado para
                    salvar outro campo sem trocar a condição (o PATCH só valida
                    quando o valor muda). */}
                {condicao &&
                  !condicoesDePagamento.some(
                    (n) => n.trim().toLocaleLowerCase("pt-BR") === condicao.trim().toLocaleLowerCase("pt-BR"),
                  ) && <option value={condicao}>{`${condicao} (${t("legado")})`}</option>}
              </select>
              <Input
                value={transportadora}
                onChange={(e) => setTransportadora(e.target.value)}
                placeholder={t("Transportadora")}
              />
              <Input
                value={rastreamento}
                onChange={(e) => setRastreamento(e.target.value)}
                placeholder={t("Rastreamento")}
              />
              <Input
                value={contatoNoCliente}
                onChange={(e) => setContatoNoCliente(e.target.value)}
                placeholder={t("Contato no cliente")}
              />
              <Input
                value={endereco}
                onChange={(e) => setEndereco(e.target.value)}
                placeholder={t("Endereço de entrega")}
                className="sm:col-span-2"
              />
              {!endereco.trim() && contato?.endereco && (
                <div className="sm:col-span-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setEndereco(contato.endereco ?? "")}
                  >
                    {t("Usar endereço do cliente")}
                  </Button>
                </div>
              )}
              <Input
                value={informacoesFiscais}
                onChange={(e) => setInformacoesFiscais(e.target.value)}
                placeholder={t("Informações Fiscais")}
                className="sm:col-span-2"
              />
              <Input
                value={obs}
                onChange={(e) => setObs(e.target.value)}
                placeholder={t("Observação")}
                className="sm:col-span-2"
              />
              <div className="flex gap-2 sm:col-span-2">
                <Button size="sm" onClick={() => void salvarDetalhes()}>
                  {t("Salvar")}
                </Button>
                <Button size="sm" variant="outline" onClick={() => setEditando(false)}>
                  {t("Cancelar")}
                </Button>
              </div>
            </div>
          ) : (
            <Button size="sm" variant="outline" onClick={() => setEditando(true)}>
              {t("Alterar detalhes do pedido")}
            </Button>
          ))}
      </Card>

      {/* FINANCEIRO */}
      <FinanceiroDoPedido pedidoId={pedido.id} status={pedido.status} />

      {/* FISCAL */}
      <FiscalDoPedido
        pedidoId={pedido.id}
        exigeNf={Boolean(pedido.exige_nf)}
        podeEditar={podeEditar}
        aoAlternarNf={alternarNf}
      />

      {/* HISTÓRICO */}
      <Card className="hover-raise p-4">
        <p className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground">
          {t("HISTÓRICO")}
        </p>
        {timeline === null ? (
          <p className="text-xs text-muted-foreground">…</p>
        ) : timeline.length === 0 ? (
          <p className="text-xs text-muted-foreground">—</p>
        ) : (
          <ul className="space-y-1 text-xs">
            {timeline.map((l, i) => (
              <li key={i} className="flex gap-2">
                <span className="font-medium">{l.acao}</span>
                <span className="text-muted-foreground">
                  {l.por} · {new Date(l.em).toLocaleString(tagIdioma)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
