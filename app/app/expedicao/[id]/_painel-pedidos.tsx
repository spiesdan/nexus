"use client";

/**
 * PAINEL DE PEDIDOS DISPONÍVEIS — o começo do workbench (prompt §5).
 *
 * Sai o diálogo de "Adicionar pedido": a doca precisa ver a fila, comparar
 * pedidos e selecionar vários sem perder o contexto da carga. Aqui a fila é
 * um painel da etapa 1, com busca, filtro, seleção múltipla, escopo explícito
 * da seleção e contador. Pedido já em outra rota aparece DESABILITADO e
 * nomeado — a rota recusa a inclusão com 409, então a tela tem de dizer isso
 * ANTES do clique.
 */
import * as React from "react";

import { NexusErrorState } from "@/components/nexus-ui/feedback/NexusErrorState";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { comoMoeda } from "@/lib/format/moeda";
import { NumeroDoPedido } from "@/components/pedidos/numero-do-pedido";
import { resumoDaPagina } from "@/lib/expedicao/fila-da-expedicao";
import { STATUS_EMBARCAVEIS } from "@/lib/schemas/expedicao";
import { cn } from "@/lib/utils";

interface Elegivel {
  id: string;
  numero: number;
  numero_mercos?: number | null;
  cliente_nome: string;
  cidade: string | null;
  endereco_entrega?: string | null;
  total_cents: number;
  status: string;
  /** `em_outra_rota` é devolvido pelo GET: pedido já alocado noutro romaneio. */
  em_outra_rota?: boolean;
}

interface Resposta {
  data: {
    carga_status: string;
    pedidos: Elegivel[];
    em_outra_rota: {
      id: string;
      numero: number;
      numero_mercos?: number | null;
      cliente_nome: string;
    }[];
    /** Total de elegíveis na fila (com a busca), não só a página. */
    total: number;
    pagina: number;
    limite: number;
  };
}

function numeroDoPedido(numero: number): string {
  return `PED-${String(numero).padStart(4, "0")}`;
}

export function PainelDePedidosDisponiveis({
  cargaId,
  podeOperar,
  aoAdicionar,
}: {
  cargaId: string;
  podeOperar: boolean;
  aoAdicionar: () => void | Promise<void>;
}) {
  const t = useT();
  /** A página do painel é a mesma 50 da fila da nova carga. */
  const LIMITE = 50;
  const [pedidos, setPedidos] = React.useState<Elegivel[] | null>(null);
  const [ocupados, setOcupados] = React.useState<Resposta["data"]["em_outra_rota"]>([]);
  const [erro, setErro] = React.useState(false);
  /** Texto do campo; o termo que vai ao servidor é o aplicado (debounce/Enter). */
  const [busca, setBusca] = React.useState("");
  const [buscaAplicada, setBuscaAplicada] = React.useState("");
  const [status, setStatus] = React.useState("");
  const [pagina, setPagina] = React.useState(1);
  const [total, setTotal] = React.useState(0);
  const [carregando, setCarregando] = React.useState(true);
  const [selecionados, setSelecionados] = React.useState<Set<string>>(new Set());
  const [salvando, setSalvando] = React.useState(false);
  /**
   * A2: adicionar um pedido sem descer até o rodapé.
   *
   * Em carga longa o botão de lote fica no fim do painel, e o pedido que a
   * pessoa acabou de marcar no topo exige rolar a lista inteira. O botão da
   * própria linha faz o mesmo POST de um item; `adicionandoId` é o cadeado
   * para o clique duplo não criar duas tentativas concorrentes.
   */
  const [adicionandoId, setAdicionandoId] = React.useState<string | null>(null);
  const buscaRef = React.useRef<HTMLInputElement>(null);
  /** Timer do debounce da busca; Enter e unmount o cancelam. */
  const debounceRef = React.useRef<number | null>(null);

  /**
   * A BUSCA É DO SERVIDOR.
   *
   * Antes o GET vinha sem `busca`/`pagina`: a tela recebia os 50 mais novos e
   * filtrava em memória. Com 528 elegíveis, o pedido 19740 (61º) não existia
   * nessa página e a busca não tinha o que achar. Agora o termo e a página vão
   * no GET, e o `total` da resposta é o da fila inteira — não o da página.
   */
  const carregar = React.useCallback(async () => {
    setErro(false);
    setCarregando(true);
    try {
      const params = new URLSearchParams({ pagina: String(pagina), limite: String(LIMITE) });
      if (buscaAplicada !== "") params.set("busca", buscaAplicada);
      if (status !== "") params.set("status", status);
      const corpo = await apiClient.get<Resposta>(
        `/api/v1/shipments/${cargaId}/orders?${params.toString()}`,
      );
      const lista = corpo?.data?.pedidos ?? [];
      const totalNovo = corpo?.data?.total ?? 0;
      setPedidos(lista);
      setOcupados(corpo?.data?.em_outra_rota ?? []);
      setTotal(totalNovo);
      // O último item da página pode ter acabado de entrar na carga: se a
      // página ficou fora do alcance, o resumo manda voltar para a última.
      const ajuste = resumoDaPagina(totalNovo, pagina, LIMITE);
      if (ajuste.pagina !== pagina) setPagina(ajuste.pagina);
    } catch (e) {
      setErro(true);
      showApiError(e);
    } finally {
      setCarregando(false);
    }
  }, [cargaId, buscaAplicada, status, pagina]);

  React.useEffect(() => {
    // `carregar` só toca estado depois do fetch; é a busca do servidor, não
    // derivação de render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void carregar();
  }, [carregar]);

  React.useEffect(() => {
    return () => {
      if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
    };
  }, []);

  /** Digitar espera 350 ms; Enter aplica na hora. */
  function digitarBusca(valor: string) {
    setBusca(valor);
    if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      setBuscaAplicada(valor.trim());
      setPagina(1);
    }, 350);
  }

  function aplicarBusca() {
    if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
    setBuscaAplicada(busca.trim());
    setPagina(1);
  }

  const resumo = resumoDaPagina(total, pagina, LIMITE);
  const lista = pedidos ?? [];

  function alternar(id: string) {
    setSelecionados((atual) => {
      const proximo = new Set(atual);
      if (proximo.has(id)) proximo.delete(id);
      else proximo.add(id);
      return proximo;
    });
  }

  function selecionarFiltrados() {
    setSelecionados((atual) => {
      const proximo = new Set(atual);
      for (const p of lista) proximo.add(p.id);
      return proximo;
    });
  }

  async function adicionar(ids: string[] = [...selecionados]) {
    if (ids.length === 0 || salvando || adicionandoId !== null) return;
    const umSo = ids.length === 1 ? ids[0]! : null;
    if (umSo) setAdicionandoId(umSo);
    else setSalvando(true);
    try {
      await apiClient.post(`/api/v1/shipments/${cargaId}/orders`, {
        order_ids: ids,
      });
      setSelecionados((atual) => {
        const proximo = new Set(atual);
        for (const id of ids) proximo.delete(id);
        return proximo;
      });
      await aoAdicionar();
      await carregar();
    } catch (e) {
      showApiError(e);
    } finally {
      if (umSo) setAdicionandoId(null);
      else setSalvando(false);
    }
  }

  const desabilitado = !podeOperar || salvando || adicionandoId !== null;

  return (
    <Card
      id="painel-pedidos-disponiveis"
      data-testid="painel-pedidos-disponiveis"
      className="min-w-0 scroll-mt-44 overflow-hidden p-0"
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-stage-2/60 px-3.5 py-2.5">
        <div className="min-w-0">
          <p className="text-[12px] font-semibold tracking-[0.14em] text-muted-foreground uppercase">
            {t("Etapa 1")}
          </p>
          <h2 className="text-sm font-medium text-text">{t("Pedidos disponíveis")}</h2>
          <p className="text-[12px] text-text-subtle">
            {t("Só entram os que você selecionar. Pedido em outra rota não pode entrar.")}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="min-h-11"
            onClick={() => void carregar()}
            disabled={salvando || carregando}
          >
            {t("Atualizar")}
          </Button>
        </div>
      </header>

      <div className="space-y-3 p-3.5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <input
            ref={buscaRef}
            value={busca}
            onChange={(e) => digitarBusca(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                aplicarBusca();
              }
            }}
            placeholder={t("Pedido, número do Mercos, cliente ou endereço…")}
            aria-label={t("Buscar pedido disponível")}
            className="min-h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm text-text"
          />
          <select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPagina(1);
            }}
            aria-label={t("Filtrar por status")}
            className="min-h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm text-text sm:w-48"
          >
            <option value="">{t("Todos os status")}</option>
            {STATUS_EMBARCAVEIS.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>

        {erro ? (
          <NexusErrorState
            title={t("Não foi possível carregar os pedidos.")}
            description={t("A fila de embarque não respondeu. Tente de novo.")}
            onRetry={() => void carregar()}
          />
        ) : carregando ? (
          <div className="space-y-2" aria-busy="true" aria-label={t("Carregando pedidos")}>
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-14 animate-pulse rounded-lg bg-muted" />
            ))}
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="min-h-11"
                onClick={selecionarFiltrados}
                disabled={lista.length === 0 || desabilitado}
              >
                {t("Selecionar esta página")} ({lista.length})
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="min-h-11"
                onClick={() => setSelecionados(new Set())}
                disabled={selecionados.size === 0}
              >
                {t("Limpar seleção")}
              </Button>
              <span
                className="text-[12px] text-text-subtle tabular-nums"
                role="status"
                data-testid="painel-pedidos-total"
              >
                {resumo.inicio}–{resumo.fim} {t("de")} {total} {t("pedidos")} · {t("página")}{" "}
                {resumo.pagina} {t("de")} {resumo.totalPaginas}
              </span>
            </div>

            {total === 0 && (buscaAplicada !== "" || status !== "") && (
              <div className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm">
                <p className="font-medium text-text">{t("Nenhum pedido com esse termo.")}</p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="mt-3 min-h-11"
                  onClick={() => {
                    if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
                    setBusca("");
                    setBuscaAplicada("");
                    setStatus("");
                    setPagina(1);
                  }}
                >
                  {t("Limpar busca")}
                </Button>
              </div>
            )}
            {total === 0 && buscaAplicada === "" && status === "" && (
              <div className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
                {t("Nenhum pedido aguardando embarque nesta organização.")}
              </div>
            )}
            {(lista.length > 0 || ocupados.length > 0) && (
              <ul className="divide-y divide-border rounded-lg border border-border">
                {lista.map((p) => {
                  const marcado = selecionados.has(p.id);
                  return (
                    <li
                      key={p.id}
                      className={cn(
                        "flex items-start gap-3 border-l-2 px-3 py-2.5",
                        marcado ? "border-accent bg-accent-soft/60" : "border-transparent",
                      )}
                    >
                      <label htmlFor={`pedido-${p.id}`} className="min-w-0 flex-1 cursor-pointer">
                        <span className="flex flex-wrap items-baseline justify-between gap-x-2">
                          <span className="text-sm font-medium text-text">
                            <NumeroDoPedido numero={p.numero} numeroMercos={p.numero_mercos} /> ·{" "}
                            {p.cliente_nome}
                          </span>
                          <span className="text-xs text-text tabular-nums">
                            {comoMoeda(p.total_cents, "BRL")}
                          </span>
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {p.endereco_entrega ?? p.cidade ?? t("Sem endereço no cadastro")}
                        </span>
                        <span className="mt-0.5 flex flex-wrap items-center gap-2 text-[12px] text-text-subtle">
                          <Badge variant="outline" className="h-4 px-1.5 text-[12px]">
                            {p.status}
                          </Badge>
                          <span className={p.endereco_entrega ? undefined : "text-warning-fg"}>
                            {p.endereco_entrega
                              ? t("Endereço no pedido")
                              : t("Sem endereço — pode incluir na carga; a parada fica sem pino até corrigir o cadastro")}
                          </span>
                          {marcado && (
                            <button
                              type="button"
                              onClick={() => alternar(p.id)}
                              className="text-accent-ink underline underline-offset-2"
                            >
                              {t("Remover da seleção")}
                            </button>
                          )}
                        </span>
                        <input
                          id={`pedido-${p.id}`}
                          type="checkbox"
                          aria-label={`${t("Selecionar")} ${numeroDoPedido(p.numero)}`}
                          checked={marcado}
                          onChange={() => alternar(p.id)}
                          disabled={desabilitado}
                          className="mt-0.5 h-5 w-5 shrink-0 accent-accent"
                        />
                      </label>
                      {/* A2: o pedido marcado ganha a ação na PRÓPRIA linha —
                          em carga longa o botão de lote fica no rodapé e
                          obriga a rolar a lista inteira para incluir o que
                          está no topo. O lote continua no rodapé. */}
                      {marcado && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="min-h-11 shrink-0 self-end"
                          data-testid={`adicionar-pedido-${p.id}`}
                          aria-label={`${t("Adicionar")} ${numeroDoPedido(p.numero)}`}
                          onClick={() => void adicionar([p.id])}
                          disabled={desabilitado || adicionandoId !== null}
                        >
                          {adicionandoId === p.id ? t("Adicionando…") : t("Adicionar")}
                        </Button>
                      )}
                    </li>
                  );
                })}
                {ocupados.map((p) => (
                  <li
                    key={`ocupado-${p.id}`}
                    className="flex items-start gap-3 bg-muted/30 px-3 py-2.5 text-muted-foreground"
                  >
                    <input
                      type="checkbox"
                      disabled
                      checked={false}
                      className="mt-1 h-5 w-5 shrink-0"
                      aria-label={t("Indisponível")}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="text-sm">
                        <NumeroDoPedido numero={p.numero} numeroMercos={p.numero_mercos} /> ·{" "}
                        {p.cliente_nome}
                      </span>
                      <span className="block text-[12px] text-warning-fg">
                        {t("Já em outra rota")}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}

            {resumo.totalPaginas > 1 && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="min-h-11"
                    data-testid="painel-pedidos-pagina-anterior"
                    onClick={() => setPagina((p) => Math.max(1, p - 1))}
                    disabled={resumo.pagina <= 1 || carregando}
                  >
                    {t("Anterior")}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="min-h-11"
                    data-testid="painel-pedidos-pagina-proxima"
                    onClick={() => setPagina((p) => Math.min(resumo.totalPaginas, p + 1))}
                    disabled={resumo.pagina >= resumo.totalPaginas || carregando}
                  >
                    {t("Próxima")}
                  </Button>
                </div>
                <span className="text-[12px] text-text-subtle" data-testid="painel-pedidos-pagina">
                  {t("Página")} {resumo.pagina} {t("de")} {resumo.totalPaginas}
                </span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2">
              <span className="text-xs font-medium text-text tabular-nums" role="status">
                {selecionados.size} {t("selecionados")}
              </span>
              <Button
                type="button"
                onClick={() => void adicionar()}
                disabled={desabilitado || selecionados.size === 0}
              >
                {salvando
                  ? t("Adicionando…")
                  : selecionados.size === 1
                    ? t("Adicionar 1 pedido")
                    : `${t("Adicionar")} ${selecionados.size} ${t("pedidos")}`}
              </Button>
            </div>
          </>
        )}
      </div>
    </Card>
  );
}
