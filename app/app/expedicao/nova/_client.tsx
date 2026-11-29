"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { useDockPresente } from "@/components/shell/DockPresence";
import { nexusToast } from "@/components/nexus-ui/feedback/nexus-toast";
import { NexusPageHeader } from "@/components/nexus-ui/layout/NexusPageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { diaDeReferencia, filtrarEmbarcaveisPor, temCidade } from "@/lib/expedicao/buscar-embarcavel";
import { alcanceDaSelecao, alternarNaSelecao, resumoDaPagina } from "@/lib/expedicao/fila-da-expedicao";
import { comoMoeda, numeroDoPedido } from "@/lib/format/moeda";
import { prontidaoDaCarga } from "@/lib/expedicao/prontidao";
import { numeroDaCarga } from "@/lib/schemas/expedicao";
import { type MudancaDoMercos, type PedidoComercial } from "@/lib/schemas/pedidos";
import {
  CaretLeft,
  Funnel,
  MagnifyingGlass,
  Package,
  X,
} from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

/** Uma mudança que a revisão do Mercos aplicou em um pedido embarcado. */
type MudancaCarregada = {
  numero: number;
  mercos_ultima_mudanca: MudancaDoMercos | null;
};

/** `2026-10-26` → `26/10`; string vazia → `—` (nunca "Invalid Date"). */
function diaCurto(chave: string | null | undefined): string {
  if (!chave || chave.length < 10) return "—";
  return `${chave.slice(8, 10)}/${chave.slice(5, 7)}`;
}

/**
 * A SUBTELA DE MONTAGEM — uma tarefa, três passos, sem a fila disputando espaço.
 *
 * A ordem é a do trabalho: primeiro quem leva (veículo/motorista), depois o que
 * leva (pedidos), e por último a conferência do que vai sair. No desktop a
 * conferência acompanha a escolha na coluna da direita; no celular ela vem
 * depois da lista, com o mesmo botão de criar.
 */
export function NovaCargaClient({
  embarcaveis,
  totalNaFila = embarcaveis.length,
  pagina = 1,
  limite = embarcaveis.length || 1,
  q = "",
  enderecoResolvido,
  cidadePorContato,
  textos,
}: {
  embarcaveis: PedidoComercial[];
  /** Total EXATO da fila (não o tamanho da página). */
  totalNaFila?: number;
  /** Página 1-based da fila. */
  pagina?: number;
  /** Tamanho da página pedido ao servidor. */
  limite?: number;
  /** Busca aplicada no servidor, em toda a fila. */
  q?: string;
  /** Pedido → endereço efetivo da entrega (cadastro incluído), resolvido no servidor. */
  enderecoResolvido?: Record<string, string | null>;
  /** `contact_id` → "CIDADE/UF". A cidade do cadastro, para o filtro achar quem não tem endereço no pedido. */
  cidadePorContato: Record<string, string>;
  textos: { titulo: string; subtitulo: string; voltar: string };
}) {
  const t = useT();
  const router = useRouter();

  const [placa, setPlaca] = React.useState("");
  const [veiculo, setVeiculo] = React.useState("");
  const [motorista, setMotorista] = React.useState("");
  const [busca, setBusca] = React.useState(q);
  const [cidade, setCidade] = React.useState("");
  const [de, setDe] = React.useState("");
  const [ate, setAte] = React.useState("");
  const [filtrosAbertos, setFiltrosAbertos] = React.useState(false);
  const [selecionados, setSelecionados] = React.useState<string[]>([]);
  // A PÁGINA MUDA; A SELEÇÃO NÃO. Guardar só o id perderia o pedido quando a
  // página seguinte chegasse (ele não está mais em `embarcaveis`) e a revisão
  // ficaria sem cliente/valor. O detalhe é capturado no clique e sobrevive.
  const [detalhePorId, setDetalhePorId] = React.useState<Record<string, PedidoComercial>>({});
  // Passos são botões, não abas: a seleção fica no estado do componente e
  // sobrevive a voltar/avançar.
  const [passo, setPasso] = React.useState<1 | 2 | 3>(1);
  const [enviando, setEnviando] = React.useState(false);

  /*
   * O TECLADO É UMA VIEWPORT MENOR, e o `fixed` não sabe disso.
   *
   * Com o teclado aberto no passo 2 (placa/motorista), o iOS encolhe a
   * viewport VISUAL mantendo a de layout: a barra `fixed` continua ancorada no
   * rodapé de baixo do teclado, fora do alcance. Aqui a sobra é medida pelo
   * `visualViewport` e sobe a barra acima do teclado; o dock continua na
   * página, atrás do teclado, sem `SEM_DOCK` novo.
   */
  const dockPresenteNaTela = useDockPresente();
  const [tecladoPx, setTecladoPx] = React.useState(0);
  React.useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const medir = () => {
      const coberto = window.innerHeight - (vv.height + vv.offsetTop);
      // Trocas de barra do navegador mexem alguns px; teclado cobre centenas.
      setTecladoPx(coberto > 120 ? Math.round(coberto) : 0);
    };
    medir();
    vv.addEventListener("resize", medir);
    vv.addEventListener("scroll", medir);
    return () => {
      vv.removeEventListener("resize", medir);
      vv.removeEventListener("scroll", medir);
    };
  }, []);

  const cidadeDoContato = React.useCallback(
    (id: string | null | undefined) => (id ? (cidadePorContato[id] ?? null) : null),
    [cidadePorContato],
  );

  const filtrando = busca.trim() !== "" || cidade.trim() !== "" || de !== "" || ate !== "";
  const filtroDePedidoAtivo = cidade.trim() !== "" || de !== "" || ate !== "";

  /**
   * Os ESCOLHIDOS saem do filtro de propósito.
   *
   * Sem isto, quem marca três pedidos, digita o número do quarto e não acha o
   * quarto percebe que os três sumiram da tela — e a carga é montada no escuro:
   * a pessoa acredita que marcou, clica em criar, e o servidor leva o que
   * estava marcado. A seleção é o que vira carga, então ela fica num bloco
   * próprio, sempre visível; o filtro é só uma forma de achar mais rápido o que
   * ainda FALTA marcar.
   *
   * Por isso eles saem da lista de baixo também, e não aparecem duas vezes: sem
   * esta exclusão, um selecionado que casasse com a busca reapareceria ali com
   * a caixa DESMARCADA — marcar de novo não faria nada e desmarcar tiraria da
   * carga, sem nenhum dos dois fazer o que a caixa diz.
   */
  const jaSelecionados = React.useMemo(
    () =>
      selecionados
        .map((id) => detalhePorId[id])
        .filter((p): p is PedidoComercial => Boolean(p)),
    [selecionados, detalhePorId],
  );
  /**
   * O filtro é aplicado ANTES de tirar os selecionados: a contagem "3 de 10"
   * precisa falar do que o filtro achou, e não do que sobrou para marcar —
   * senão o número muda para menos a cada pedido marcado, sem explicação.
   */
  const resultadosDoFiltro = React.useMemo(
    () => filtrarEmbarcaveisPor(embarcaveis, { busca, cidade, de, ate }, cidadeDoContato),
    [embarcaveis, busca, cidade, de, ate, cidadeDoContato],
  );
  const filtrados = React.useMemo(
    () => resultadosDoFiltro.filter((p) => !selecionados.includes(p.id)),
    [resultadosDoFiltro, selecionados],
  );

  /**
   * Quantos pedidos o filtro de cidade NÃO tem como julgar.
   *
   * Sem isto, filtrar por cidade devolve uma lista curta (ou vazia) e a pessoa
   * conclui que o pedido não está na fila — quando o que falta é o cadastro.
   * O endereço de entrega é digitado por pedido e a maioria não tem; quem não
   * tem endereço nem cidade no contato fica invisível para o filtro.
   */
  const semCidade = React.useMemo(
    () =>
      cidade.trim() === ""
        ? 0
        : embarcaveis.filter((p) => !temCidade(p, cidadeDoContato)).length,
    [cidade, embarcaveis, cidadeDoContato],
  );

  const totalSelecionado = React.useMemo(
    () => jaSelecionados.reduce((soma, p) => soma + (p.total_cents || 0), 0),
    [jaSelecionados],
  );

  function alternar(p: PedidoComercial) {
    setSelecionados((s) => alternarNaSelecao(s, p.id));
    setDetalhePorId((atual) => (atual[p.id] ? atual : { ...atual, [p.id]: p }));
  }

  const { totalPaginas } = resumoDaPagina(totalNaFila, pagina, limite);
  const alcance = alcanceDaSelecao(totalNaFila, embarcaveis.length);

  /** URL da fila preservando a busca remota; página 1 não suja a URL. */
  function urlDaPagina(n: number) {
    const params = new URLSearchParams();
    if (q !== "") params.set("q", q);
    if (n > 1) params.set("pagina", String(n));
    const query = params.toString();
    return `/app/expedicao/nova${query ? `?${query}` : ""}`;
  }

  /** Enter/botão: a busca é do SERVIDOR, em toda a fila — não só do lote. */
  /** Marca TODOS os resultados visíveis do filtro, com o escopo escrito. */
  function selecionarFiltrados() {
    setSelecionados((atual) => {
      const ids = new Set(atual);
      for (const p of filtrados) ids.add(p.id);
      return [...ids];
    });
    setDetalhePorId((atual) => {
      const proximo = { ...atual };
      for (const p of filtrados) proximo[p.id] = p;
      return proximo;
    });
  }

  function buscarNaFila() {
    const params = new URLSearchParams();
    if (busca.trim() !== "") params.set("q", busca.trim());
    const query = params.toString();
    router.push(`/app/expedicao/nova${query ? `?${query}` : ""}`);
  }

  function limparFiltroDePedido() {
    setCidade("");
    setDe("");
    setAte("");
  }

  async function criar() {
    if (selecionados.length === 0) {
      nexusToast.error(t("Selecione ao menos 1 pedido para embarcar."));
      return;
    }
    setEnviando(true);
    try {
      const corpo = await apiClient.post<{
        data: { id: string; numero: number; mudancas?: MudancaCarregada[] } | null;
      }>(`/api/v1/shipments`, {
        ...(placa.trim() ? { placa: placa.trim() } : {}),
        ...(veiculo.trim() ? { veiculo_tipo: veiculo.trim() } : {}),
        ...(motorista.trim() ? { motorista_nome: motorista.trim() } : {}),
        order_ids: selecionados,
      });
      const carga = corpo?.data;
      if (!carga) throw new Error(t("A carga foi criada mas o servidor não devolveu o resumo."));

      // Ao gerar a carga, a revisão do Mercos corre sobre TODOS os pedidos que
      // estão saindo — a geração não pode partir de dado do ERP defasado.
      const numeros = jaSelecionados.map((p) => p.numero);
      await apiClient.post("/api/v1/commercial-orders/importar-mercos", { revisarNumeros: numeros });

      nexusToast.success(`${t("Carga criada")}: ${numeroDaCarga(carga.numero)}`);

      // Balão de aviso: o que o Mercos mudou nos pedidos embarcados. É a
      // mesma informação que a revisão devolveu para a ficha — a carga que vai
      // imprimir (romaneio) nasce dos itens atuais, então quem imprime não pode
      // sair com a versão antiga sem ninguém saber.
      const mudancas = carga.mudancas ?? [];
      if (mudancas.length > 0) {
        const linhas = mudancas.flatMap((m) =>
          m.mercos_ultima_mudanca
            ? [
                `${m.numero ? `PED-${String(m.numero).padStart(4, "0")}` : "—"} — ` +
                  (m.mercos_ultima_mudanca.campos ?? [])
                    .map((c) => `${c.campo}: ${String(c.de ?? "")} → ${String(c.para ?? "")}`)
                    .join("; "),
              ]
            : [],
        );
        nexusToast.warning(
          `${t("Carga criada")}: ${numeroDaCarga(carga.numero)} — ${t("Mudanças encontradas no Mercos")}. ${linhas.join(" | ")} ${t("Reimprima o romaneio para a carga sair com o pedido atualizado.")}`,
        );
      }

      router.push(`/app/expedicao/${carga.id}`);
    } catch (e) {
      showApiError(e);
      setEnviando(false);
    }
  }

  const prontidao = prontidaoDaCarga({
    selecionados,
    pedidos: [...embarcaveis, ...jaSelecionados] as Array<{
      id: string;
      endereco_entrega?: string | null;
    }>,
    enderecoResolvido,
    placa,
    motorista,
  });

  return (
    <div className="min-h-full space-y-5 p-4 sm:p-6">
      <div>
        <Link
          href="/app/expedicao"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-text"
        >
          <CaretLeft className="h-3.5 w-3.5" aria-hidden />
          {textos.voltar}
        </Link>
      </div>

      <NexusPageHeader
        title={textos.titulo}
        subtitle={textos.subtitulo}
        actions={
          <Badge variant={totalNaFila > 0 ? "default" : "neutral"} data-testid="carga-total-fila">
            {totalNaFila}{" "}
            {totalNaFila === 1 ? t("pedido na fila") : t("pedidos na fila")}
          </Badge>
        }
      />

      {/* TRÊS PASSOS, UMA PÁGINA — navegação por botão; a seleção não some. */}
      <nav aria-label={t("Passos da nova carga")} className="flex flex-wrap gap-2">
        {([
          [1, t("1 · Pedidos")],
          [2, t("2 · Equipe")],
          [3, t("3 · Revisão")],
        ] as const).map(([n, rotulo]) => (
          <button
            key={n}
            type="button"
            aria-current={passo === n ? "step" : undefined}
            onClick={() => setPasso(n)}
            className={
              passo === n
                ? "min-h-11 rounded-full bg-accent px-3 text-sm font-medium text-accent-foreground"
                : "min-h-11 rounded-full border border-border px-3 text-sm text-accent-ink"
            }
          >
            {rotulo}
          </button>
        ))}
      </nav>

      {/* ── 1. Quem leva ─────────────────────────────────────────────────── */}
      {passo === 2 && (
      <Card className="p-4">
        <fieldset className="space-y-3">
          <legend className="w-full">
            <span className="text-[10px] font-semibold tracking-[0.14em] text-muted-foreground uppercase">
              {t("2 · Quem leva")}
            </span>
            <span className="mt-0.5 block text-xs text-muted-foreground">
              {t("Veículo e motorista são opcionais, mas é o que sai no romaneio.")}
            </span>
          </legend>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="placa" className="text-xs">
                {t("Placa")}
              </Label>
              <Input
                id="placa"
                value={placa}
                onChange={(e) => setPlaca(e.target.value)}
                placeholder="ABC1D23"
                autoComplete="off"
                className="h-10"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="veiculo" className="text-xs">
                {t("Veículo")}
              </Label>
              <Input
                id="veiculo"
                value={veiculo}
                onChange={(e) => setVeiculo(e.target.value)}
                placeholder={t("Ex.: HR")}
                autoComplete="off"
                className="h-10"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="motorista" className="text-xs">
                {t("Motorista")}
              </Label>
              <Input
                id="motorista"
                value={motorista}
                onChange={(e) => setMotorista(e.target.value)}
                autoComplete="off"
                className="h-10"
              />
            </div>
          </div>
        </fieldset>
      </Card>
      )}

      {passo === 1 && (
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        {/* ── 2. O que leva ───────────────────────────────────────────────── */}
        <Card className="overflow-hidden p-0">
          <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border bg-stage-2/60 px-4 py-3">
            <div className="min-w-0">
              <p className="text-[10px] font-semibold tracking-[0.14em] text-muted-foreground uppercase">
                {t("1 · O que leva")}
              </p>
              <h2 className="text-base font-medium text-text">{t("Pedidos na fila")}</h2>
            </div>
            <Button
              type="button"
              size="sm"
              variant={filtroDePedidoAtivo ? "default" : "outline"}
              className="h-8"
              aria-expanded={filtrosAbertos}
              onClick={() => setFiltrosAbertos((v) => !v)}
            >
              <Funnel size={14} />
              {t("Cidade e período")}
              {filtroDePedidoAtivo ? " ·" : ""}
            </Button>
          </header>

          <div className="space-y-3 p-4">
            {embarcaveis.length > 0 && (
              <>
                <div className="relative">
                  <MagnifyingGlass
                    size={15}
                    className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-text-subtle"
                  />
                  <Input
                    value={busca}
                    onChange={(e) => setBusca(e.target.value)}
                    placeholder={t("Número, cliente, cidade ou CNPJ")}
                    aria-label={t("Buscar pedido")}
                    data-testid="carga-busca"
                    className="h-10 pl-9"
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        buscarNaFila();
                      }
                    }}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" size="sm" variant="outline" onClick={buscarNaFila}>
                    <MagnifyingGlass size={14} /> {t("Buscar na fila inteira")}
                  </Button>
                  {q !== "" ? (
                    <p className="text-xs text-muted-foreground" data-testid="carga-busca-remota">
                      {t("Resultados para")} <strong>{q}</strong> {t("em toda a fila.")}{" "}
                      <Link href="/app/expedicao/nova" className="underline underline-offset-4">
                        {t("Limpar")}
                      </Link>
                    </p>
                  ) : null}
                </div>

                {(filtrosAbertos || filtroDePedidoAtivo) && (
                  <div className="grid gap-2 rounded-xl border border-border bg-stage-2/60 p-2 sm:grid-cols-[1fr_auto_auto]">
                    <div className="space-y-1">
                      <Label htmlFor="carga-cidade" className="text-xs">
                        {t("Cidade")}
                      </Label>
                      <Input
                        id="carga-cidade"
                        value={cidade}
                        onChange={(e) => setCidade(e.target.value)}
                        placeholder={t("Ex.: Canoinhas")}
                        data-testid="carga-cidade"
                        className="h-9 bg-surface"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="carga-de" className="text-xs">
                        {t("De")}
                      </Label>
                      <Input
                        id="carga-de"
                        type="date"
                        value={de}
                        max={ate || undefined}
                        onChange={(e) => setDe(e.target.value)}
                        data-testid="carga-de"
                        className="h-9 bg-surface"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="carga-ate" className="text-xs">
                        {t("Até")}
                      </Label>
                      <Input
                        id="carga-ate"
                        type="date"
                        value={ate}
                        min={de || undefined}
                        onChange={(e) => setAte(e.target.value)}
                        data-testid="carga-ate"
                        className="h-9 bg-surface"
                      />
                    </div>
                    {filtroDePedidoAtivo && (
                      <div className="sm:col-span-3">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs"
                          onClick={limparFiltroDePedido}
                        >
                          <X size={12} /> {t("Limpar cidade e período")}
                        </Button>
                      </div>
                    )}
                  </div>
                )}

                {filtrando && (
                  <p className="text-xs text-muted-foreground" data-testid="carga-busca-conta">
                    {`${resultadosDoFiltro.length} de ${embarcaveis.length} pedidos${totalNaFila > embarcaveis.length ? ` ${t("nesta página")}` : ""}`}
                  </p>
                )}
                {semCidade > 0 && (
                  <p className="text-xs text-warning-fg" data-testid="carga-sem-cidade">
                    {t("{n} pedido(s) sem cidade no cadastro").replace("{n}", String(semCidade))}
                    {totalNaFila > embarcaveis.length ? ` ${t("nesta página")}` : ""}
                  </p>
                )}
                {totalNaFila > 0 ? (
                  <p className="text-xs text-muted-foreground" data-testid="carga-fila-conta">
                    {t("Mostrando {n} de {total}").replace("{n}", String(embarcaveis.length)).replace("{total}", String(totalNaFila))}
                    {totalPaginas > 1
                      ? ` · ${t("página {p} de {t}").replace("{p}", String(pagina)).replace("{t}", String(totalPaginas))}`
                      : ""}
                  </p>
                ) : null}
              </>
            )}

            {/* Seleção em lote com ESCOPO: a página ou o filtro inteiro. O
                botão só promete o que a tela tem carregado; com paginação, o
                rótulo diz "desta página" em vez de fingir "todos". */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={selecionarFiltrados}
                disabled={filtrados.length === 0}
                data-testid="carga-selecionar-filtrados"
              >
                {`${t("Selecionar os")} ${filtrados.length} ${t("filtrados")}`}
                {alcance === "pagina" ? ` ${t("desta página")}` : ""}
              </Button>
              {selecionados.length > 0 ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setSelecionados([])}
                  data-testid="carga-desfazer-selecao"
                >
                  {`${t("Desfazer seleção")} (${selecionados.length})`}
                </Button>
              ) : null}
            </div>

            {/* Busca sem resultado é "não achei", e é diferente de "não há
                pedidos": a pessoa precisa saber se o pedido não existe ou se
                digitou diferente. */}
            {embarcaveis.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border px-4 py-10 text-center">
                <Package className="h-6 w-6 text-text-subtle" aria-hidden />
                <p className="text-sm text-muted-foreground">
                  {t("Nenhum pedido aprovado, concluído ou faturado aguardando embarque.")}
                </p>
                <p className="max-w-sm text-xs text-text-subtle">
                  {t("Um pedido entra na fila quando é aprovado, concluído ou faturado.")}
                </p>
                <Button asChild size="sm" variant="outline" className="mt-1">
                  <Link href="/app/pedidos">{t("Ver pedidos")}</Link>
                </Button>
              </div>
            ) : filtrados.length === 0 ? (
              <div
                className="rounded-xl border border-dashed border-border px-4 py-8 text-center"
                data-testid="carga-busca-vazia"
              >
                <p className="text-sm text-muted-foreground">
                  {resultadosDoFiltro.length > 0
                    ? t("Todos os pedidos encontrados já estão na carga.")
                    : t("Nenhum pedido encontrado com esse termo.")}
                </p>
                {(filtrando || jaSelecionados.length > 0) && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="mt-1"
                    onClick={() => {
                      setBusca("");
                      limparFiltroDePedido();
                    }}
                  >
                    {t("Limpar busca")}
                  </Button>
                )}
              </div>
            ) : (
              <ul
                className="max-h-[26rem] divide-y divide-border overflow-y-auto rounded-xl border border-border fill-well xl:max-h-[calc(100vh-27rem)] xl:min-h-[16rem]"
                data-testid="carga-embarcaveis"
              >
                {filtrados.map((p) => {
                  const dia = diaDeReferencia(p);
                  const cidadeDoPedido = cidadeDoContato(p.contact_id);
                  return (
                    <li key={p.id}>
                      <label
                        className={cn(
                          "flex cursor-pointer items-center gap-3 px-3.5 py-3 text-sm transition-colors hover:bg-muted/40",
                        )}
                      >
                        <input
                          type="checkbox"
                          checked={selecionados.includes(p.id)}
                          onChange={() => alternar(p)}
                          data-testid={`carga-pedido-${p.numero}`}
                          className="h-4 w-4 shrink-0 accent-accent"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold whitespace-nowrap tabular-nums">
                              {numeroDoPedido(p.numero)}
                            </span>
                            {cidadeDoPedido && (
                              <span
                                className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground"
                                data-testid={`carga-cidade-${p.numero}`}
                              >
                                {cidadeDoPedido}
                              </span>
                            )}
                          </span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {p.cliente_nome}
                          </span>
                        </span>
                        <span className="shrink-0 text-right">
                          <span className="block text-sm font-semibold tabular-nums">
                            {comoMoeda(p.total_cents, p.moeda)}
                          </span>
                          <span className="block text-[10px] text-text-subtle tabular-nums">
                            {diaCurto(dia)}
                          </span>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
            {totalPaginas > 1 ? (
              <nav
                aria-label={t("Paginação da fila")}
                className="flex flex-wrap items-center justify-between gap-2"
                data-testid="carga-fila-paginacao"
              >
                {pagina > 1 ? (
                  <Button asChild size="sm" variant="outline">
                    <Link href={urlDaPagina(pagina - 1)}>{t("Anterior")}</Link>
                  </Button>
                ) : (
                  <Button size="sm" variant="outline" disabled>
                    {t("Anterior")}
                  </Button>
                )}
                <span className="text-xs text-muted-foreground tabular-nums">
                  {t("Página {p} de {t}").replace("{p}", String(pagina)).replace("{t}", String(totalPaginas))}
                </span>
                {pagina < totalPaginas ? (
                  <Button asChild size="sm" variant="outline">
                    <Link href={urlDaPagina(pagina + 1)}>{t("Próxima")}</Link>
                  </Button>
                ) : (
                  <Button size="sm" variant="outline" disabled>
                    {t("Próxima")}
                  </Button>
                )}
              </nav>
            ) : null}
          </div>
        </Card>

        {/* ── 3. O que vai ────────────────────────────────────────────────── */}
        <aside className="min-w-0 space-y-4 xl:sticky xl:top-6">
          <Card className="overflow-hidden p-0">
            <header className="flex items-center justify-between gap-2 border-b border-border bg-accent-soft px-4 py-2.5">
              <div>
                <p className="text-[10px] font-semibold tracking-[0.14em] text-muted-foreground uppercase">
                  {t("Resumo da carga")}
                </p>
                <h2 className="text-sm font-medium text-accent-ink">
                  {t("Na carga")} ({jaSelecionados.length})
                </h2>
              </div>
              {jaSelecionados.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelecionados([])}
                  className="text-xs text-muted-foreground underline underline-offset-4 hover:text-text"
                >
                  {t("Limpar seleção")}
                </button>
              )}
            </header>

            <div className="space-y-3 p-3.5" data-testid="carga-selecionados">
              {jaSelecionados.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border px-3 py-5 text-center text-xs text-muted-foreground">
                  {t("Nenhum pedido marcado ainda. Marque na lista ao lado.")}
                </p>
              ) : (
                <ul className="max-h-60 space-y-1 overflow-y-auto">
                  {jaSelecionados.map((p) => (
                    <li key={p.id}>
                      <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-transparent bg-surface px-2.5 py-2 text-sm transition-colors hover:border-accent/40">
                        <input
                          type="checkbox"
                          checked
                          onChange={() => alternar(p)}
                          data-testid={`carga-selecionado-${p.numero}`}
                          className="h-4 w-4 shrink-0 accent-accent"
                        />
                        <span className="font-medium whitespace-nowrap tabular-nums">
                          {numeroDoPedido(p.numero)}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-xs">{p.cliente_nome}</span>
                        <span className="shrink-0 text-xs font-semibold tabular-nums">
                          {comoMoeda(p.total_cents, p.moeda)}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              )}

              <dl className="flex items-baseline justify-between gap-2 border-t border-border pt-3">
                <dt className="text-[10px] font-semibold tracking-[0.12em] text-muted-foreground uppercase">
                  {t("Total da carga")}
                </dt>
                <dd className="text-base font-semibold text-text tabular-nums">
                  {comoMoeda(totalSelecionado, "BRL")}
                </dd>
              </dl>

              <ul className="space-y-1 rounded-lg border border-border bg-surface-elevated p-2.5" data-testid="prontidao-da-carga">
                {prontidao.itens.map((item) => (
                  <li key={item.texto} className="flex items-start gap-1.5 text-xs">
                    <span aria-hidden className={item.tipo === "ok" ? "text-success-fg" : item.tipo === "bloqueio" ? "text-error-fg" : "text-warning-fg"}>
                      {item.tipo === "ok" ? "✓" : "✗"}
                    </span>
                    <span className={item.tipo === "bloqueio" ? "text-error-fg" : item.tipo === "aviso" ? "text-warning-fg" : "text-text"}>
                      {item.texto}
                    </span>
                    <span className="shrink-0 text-[10px] uppercase text-muted-foreground">
                      {item.tipo === "ok" ? "ok" : item.tipo}
                    </span>
                  </li>
                ))}
              </ul>

              <Button
                className="w-full"
                disabled={enviando || !prontidao.podeCriar}
                onClick={() => void criar()}
              >
                {enviando
                  ? t("Criando…")
                  : selecionados.length > 0
                    ? `${t("Criar carga")} (${selecionados.length})`
                    : t("Criar carga")}
              </Button>
              <p className="text-center text-[11px] leading-relaxed text-text-subtle">
                {t("Criar não dá baixa nos pedidos — eles saem da fila e entram na carga.")}
              </p>
            </div>
          </Card>
        </aside>
      </div>
      )}

      {passo === 3 && (
        <Card className="space-y-3 p-4">
          <p className="text-[10px] font-semibold tracking-[0.14em] text-muted-foreground uppercase">
            {t("3 · Revisão")}
          </p>
          <h2 className="text-base font-semibold text-text">{t("Revisão da carga")}</h2>
          <ul className="space-y-1 text-sm text-text">
            <li>{t("Pedidos")}: {jaSelecionados.length}</li>
            <li>{t("Motorista")}: {motorista.trim() || t("não informado")}</li>
            <li>{t("Placa")}: {placa.trim() || t("não informada")}</li>
            <li>
              {t("Endereços")}:{" "}
              {jaSelecionados.filter(
                (p) => !(enderecoResolvido?.[p.id] ?? p.endereco_entrega ?? "").trim(),
              ).length}{" "}
              {t("sem endereço")}
            </li>
          </ul>
          <ul className="space-y-1 rounded-lg border border-border p-2.5 text-xs">
            {prontidao.itens.map((item) => (
              <li key={item.texto} className={item.tipo === "bloqueio" ? "text-error-fg" : item.tipo === "aviso" ? "text-warning-fg" : "text-text"}>
                {item.tipo === "ok" ? "✓" : "✗"} {item.texto} ({item.tipo})
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setPasso(2)} className="min-h-11">
              {t("Voltar à equipe")}
            </Button>
            <Button
              onClick={() => void criar()}
              disabled={enviando || !prontidao.podeCriar}
              className="min-h-11"
            >
              {enviando ? t("Criando…") : `${t("Confirmar carga")} (${selecionados.length})`}
            </Button>
          </div>
        </Card>
      )}

      {/* AVANÇAR — COMPÕE COM O DOCK, não o esconde.
          O dock é fixo no rodapé (`MobileDock.tsx:49-51`, ~57 px + safe area) e
          cobria o botão quando ele entrava na viewport: o primeiro toque caía
          na barra de navegação. Esconder o dock aqui seria exceção, não
          precedente (o comentário de `SEM_DOCK` fixa a regra). Esta barra fica
          ACIMA dele — mesmo lugar no desktop, onde volta ao rodapé do conteúdo.
          O `pb-24` do `main` (`AppShell.tsx:127-131`) já reserva a faixa do
          dock; o respiro abaixo garante que o fim do conteúdo pare acima desta
          barra, não atrás dela.
          57 px = 44 do item + 12 do `py-1.5` + 1 da borda. O `env()` cobre o
          aparelho com home indicator; sem ele a barra encostaria no dock. */}
      {passo < 3 && (
        <>
          <div aria-hidden className="h-4 md:hidden" />
          <div
            data-testid="barra-avancar"
            data-dock={dockPresenteNaTela ? "presente" : "ausente"}
            className={cn(
              "fixed inset-x-0 z-30 border-t border-border bg-background px-4 py-2.5 md:static md:z-auto md:border-0 md:bg-transparent md:p-0",
              dockPresenteNaTela
                ? "bottom-[calc(3.5rem_+_1px_+_env(safe-area-inset-bottom))]"
                : // Sem dock não há de que compor: a barra desce até o
                  // rodapé. O `env()` do home indicator vai num wrapper, porque
                  // o gate de espaçamento só aceita valor arbitrário que começa
                  // com `env(` — `calc()` nele reprova.
                  "bottom-0",
            )}
            style={tecladoPx > 0 ? { bottom: tecladoPx } : undefined}
          >
            <div className={cn(!dockPresenteNaTela && "pb-[env(safe-area-inset-bottom)] md:pb-0")}>
              <Button
                className="min-h-11 w-full md:w-auto"
                onClick={() => setPasso((p) => (p === 1 ? 2 : 3) as 2 | 3)}
              >
                {passo === 1
                  ? selecionados.length === 0
                    ? t("Continuar: escolha os pedidos")
                    : t("Continuar: equipe e veículo")
                  : t("Continuar: revisão")}
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
