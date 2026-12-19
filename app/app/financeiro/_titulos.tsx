"use client";

import * as React from "react";
import Link from "next/link";

import { COPY, showApiError } from "@/components/feedback/ApiErrorToast";
import { nexusToast } from "@/components/nexus-ui/feedback/nexus-toast";
import { NexusDataTable } from "@/components/nexus-ui/data/NexusDataTable";
import { NexusEmptyState } from "@/components/nexus-ui/feedback/NexusEmptyState";
import { FilterSearch } from "@/components/filters/FilterBar";
import { RecorteDaLista } from "@/components/fiscal/RecorteDaLista";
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
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { useDebouncedCallback } from "@/hooks/useDebouncedCallback";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import { comoMoeda, numeroDoPedido } from "@/lib/format/moeda";
import { paraCSV } from "@/lib/comercial/relatorios";
import { Receipt } from "@/lib/ui/icons";
import type { Titulo } from "@/app/api/v1/titulos/route";

/**
 * Contrato aditivo do GET /api/v1/titulos (C1-B): os KPIs vêm calculados do
 * servidor sobre TODOS os pedidos elegíveis da org — a tela nunca soma linhas
 * filtradas para Virar cartão.
 */
export interface MetaTitulos {
  total_pedidos: number;
  pedidos_carregados: number;
  truncado: boolean;
  total_pedidos_org: number;
  kpis_incompletos: boolean;
  kpis: {
    vencido_cents: number;
    a_vencer_cents: number;
    recebido_cents: number;
  };
  kpis_escopo: "todos";
}

/** Pílula de situação única (tabela e cards bebem daqui, sem duplicar cor). */
function SituacaoTitulo({ l, t }: { l: Titulo; t: (texto: string) => string }) {
  if (l.baixado_em) return <Badge variant="info">{t("Recebido")}</Badge>;
  if (l.situacao === "vencido") return <Badge variant="error">{t("Vencido")}</Badge>;
  return <Badge variant="success">{t("A vencer")}</Badge>;
}

function mensagemInline(err: unknown, t: (texto: string) => string): string {
  if (err instanceof ApiError) {
    const entry = COPY[err.code];
    if (entry?.msg) return t(entry.msg);
    if (err.message) return t(err.message);
    return t("Erro inesperado. Tente novamente.");
  }
  return t("Erro inesperado. Tente novamente.");
}

type AcaoDoTitulo = { tipo: "baixa" | "estorno"; titulo: Titulo };

/**
 * Aba "Títulos" do Financeiro (S100 4e): era a rota /app/titulos inteira —
 * hoje vive dentro de /app/financeiro e a rota antiga redireciona para cá.
 * Sem cabeçalho de página: quem titula a tela é o NexusPageHeader do
 * Financeiro; o gatilho da aba já é o rótulo "Títulos".
 */
export function AbaTitulos({
  podeDarBaixa,
  buscaInicial,
}: {
  podeDarBaixa: boolean;
  buscaInicial?: string;
}) {
  const tagIdioma = useTagDeIdioma();
  const t = useT();
  const [situacao, setSituacao] = React.useState("");
  const [busca, setBusca] = React.useState(buscaInicial ?? "");
  const [linhas, setLinhas] = React.useState<Titulo[]>([]);
  const [meta, setMeta] = React.useState<MetaTitulos | null>(null);
  const [carregando, setCarregando] = React.useState(true);

  const [acao, setAcao] = React.useState<AcaoDoTitulo | null>(null);
  const [observacao, setObservacao] = React.useState("");
  const [enviando, setEnviando] = React.useState(false);
  const [erroAcao, setErroAcao] = React.useState<string | null>(null);

  async function carregar(s: string, b: string) {
    setCarregando(true);
    try {
      const qs = new URLSearchParams();
      if (s) qs.set("situacao", s);
      if (b.trim()) qs.set("busca", b.trim());
      const query = qs.toString();
      const corpo = await apiClient.get<{ data: Titulo[]; meta?: MetaTitulos }>(
        `/api/v1/titulos${query ? `?${query}` : ""}`,
      );
      setLinhas(corpo.data ?? []);
      setMeta(corpo.meta ?? null);
    } catch (e) {
      showApiError(e);
    } finally {
      setCarregando(false);
    }
  }

  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void carregar("", buscaInicial ?? "");
    // O primeiro load é este: `buscaInicial` é o termo que veio na URL pela
    // busca global (§17). Depois disso quem manda é o debounced abaixo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Digitou: recarrega sem tecla. O servidor é quem filtra (mesmo `busca` da
  // Global Search), então a página e a paleta nunca divergem sobre o que o
  // termo achou — e não são 2000 linhas refiltradas no cliente a cada tecla.
  const recarregarPorBusca = useDebouncedCallback((b: string) => {
    void carregar(situacao, b);
  }, 300);
  const primeiraExecucao = React.useRef(true);
  React.useEffect(() => {
    // Na montagem o load imediato de cima já respondeu; o debounced só entra
    // quando o usuário digita de fato, senão a lista carregaria DUAS vezes.
    if (primeiraExecucao.current) {
      primeiraExecucao.current = false;
      return;
    }
    recarregarPorBusca(busca);
  }, [busca, recarregarPorBusca]);

  function exportar() {
    const blob = new Blob(
      [
        "﻿" +
          paraCSV(
            ["Vencimento", "Cliente", "Pedido", "Parcela", "Valor (R$)", "Situação"],
            linhas.map((l) => [
              new Date(`${l.vencimento}T12:00:00Z`).toLocaleDateString(tagIdioma),
              l.cliente_nome,
              numeroDoPedido(l.numero),
              `${l.parcela}/${l.de}`,
              (l.valor_cents / 100).toLocaleString(tagIdioma, { minimumFractionDigits: 2 }),
              l.baixado_em ? "Recebido" : l.situacao === "vencido" ? "Vencido" : "A vencer",
            ]),
          ),
      ],
      { type: "text/csv;charset=utf-8" },
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "titulos.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  function abrirAcao(tipo: AcaoDoTitulo["tipo"], l: Titulo) {
    setObservacao("");
    setErroAcao(null);
    setAcao({ tipo, titulo: l });
  }

  function fecharAcao() {
    if (enviando) return;
    setAcao(null);
    setObservacao("");
    setErroAcao(null);
  }

  async function confirmarAcao() {
    if (!acao || enviando) return;
    const l = acao.titulo;
    setEnviando(true);
    setErroAcao(null);
    try {
      if (acao.tipo === "baixa") {
        const payload: Record<string, unknown> = {
          order_id: l.order_id,
          parcela_n: l.parcela,
          valor_cents: l.valor_cents,
        };
        const obs = observacao.trim();
        if (obs) payload.observacao = obs;
        await apiClient.post("/api/v1/titulos/baixas", payload);
        nexusToast.success(t("Recebimento registrado"));
      } else {
        await apiClient.delete(
          `/api/v1/titulos/baixas?order_id=${encodeURIComponent(l.order_id)}&parcela_n=${l.parcela}`,
        );
        nexusToast.success(t("Baixa estornada"));
      }
      setAcao(null);
      setObservacao("");
      await carregar(situacao, busca);
    } catch (e) {
      // Erro mantém o diálogo aberto e é anunciado inline (role=alert); o
      // toast de erro só duplicaria o mesmo fato.
      setErroAcao(mensagemInline(e, t));
    } finally {
      setEnviando(false);
    }
  }

  const kpis = meta?.kpis;
  const dataDoTitulo = (l: Titulo) => new Date(`${l.vencimento}T12:00:00Z`).toLocaleDateString(tagIdioma);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <FilterSearch
          id="busca-titulo"
          label={t("Buscar")}
          value={busca}
          onChange={setBusca}
          placeholder={t("Cliente ou número do pedido")}
          dataTestId="busca-titulo"
        />
        <div className="block text-sm">
          <span className="mb-1 block text-muted-foreground">{t("Situação")}</span>
          <Select
            value={situacao || "__todas"}
            onValueChange={(v) => {
              const prox = v === "__todas" ? "" : v;
              setSituacao(prox);
              void carregar(prox, busca);
            }}
          >
            {/* O `<span>` "Situação" acima é texto solto, não rótulo: o gatilho
                é um `<button role="combobox">` e sem `aria-label` ficava sem
                nome — `button-name` crítico (WCAG 4.1.2) nas quatro
                combinações medidas em `/financeiro`. */}
            <SelectTrigger className="w-44" aria-label={t("Situação")}>
              <SelectValue placeholder={t("Todas")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__todas">{t("Todas")}</SelectItem>
              <SelectItem value="vencido">{t("Vencidos")}</SelectItem>
              <SelectItem value="a_vencer">{t("A vencer")}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {linhas.length > 0 ? (
          <Button size="sm" variant="outline" className="ml-auto" onClick={exportar}>
            Excel
          </Button>
        ) : undefined}
      </div>

      <div className="space-y-2">
        <p className="text-sm text-muted-foreground" data-testid="titulos-escopo">
          {t(
            "Escopo: todos os títulos da organização (pedidos faturados, expedidos e entregues).",
          )}
        </p>
        <p className="text-xs text-muted-foreground" data-testid="titulos-apoio">
          {t("A busca e a situação filtram só a lista abaixo; não alteram estes cartões.")}
        </p>
        {meta?.kpis_incompletos ? (
          <p
            role="status"
            data-testid="titulos-kpis-incompletos"
            className="rounded-lg border border-warning bg-warning-bg px-3 py-2 text-sm text-warning-fg"
          >
            {t("Base com mais de 2.000 pedidos: os valores podem estar incompletos.")}
          </p>
        ) : null}
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Card className="hover-raise p-4">
          <p className="text-sm text-muted-foreground">{t("Vencido")}</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums" data-testid="titulo-kpi-vencido">
            {kpis ? comoMoeda(kpis.vencido_cents, "BRL") : "—"}
          </p>
        </Card>
        <Card className="hover-raise p-4">
          <p className="text-sm text-muted-foreground">{t("A vencer")}</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums" data-testid="titulo-kpi-a-vencer">
            {kpis ? comoMoeda(kpis.a_vencer_cents, "BRL") : "—"}
          </p>
        </Card>
        <Card className="hover-raise p-4">
          <p className="text-sm text-muted-foreground">
            {t("Recebido (baixas de parcelas)")}
          </p>
          <p className="mt-1 text-2xl font-semibold tabular-nums" data-testid="titulo-kpi-recebido">
            {kpis ? comoMoeda(kpis.recebido_cents, "BRL") : "—"}
          </p>
        </Card>
      </div>

      {meta?.truncado ? (
        <RecorteDaLista
          mostrados={meta.pedidos_carregados}
          total={meta.total_pedidos}
          descricao={t("pedidos")}
        />
      ) : null}

      <NexusDataTable<Titulo>
        state={carregando ? "loading" : linhas.length === 0 ? "empty" : "ready"}
        empty={
          <NexusEmptyState
            icon={Receipt}
            headline={t("Nenhum título no filtro.")}
            subcopy={
              situacao || busca
                ? undefined
                : t("Os títulos nascem das parcelas dos pedidos faturados.")
            }
            primary={
              situacao || busca
                ? {
                    label: t("Limpar filtro"),
                    onClick: () => {
                      setSituacao("");
                      setBusca("");
                      void carregar("", "");
                    },
                  }
                : { label: t("Ver pedidos"), href: "/app/pedidos" }
            }
          />
        }
        items={linhas}
        keyOf={(l) => `${l.order_id}-${l.parcela}`}
        renderCard={(l) => (
          <div className="space-y-1 text-sm">
            <div className="flex items-center justify-between gap-2">
              <Link
                href={`/app/pedidos/${l.order_id}`}
                className="font-medium text-primary underline-offset-4 hover:underline"
              >
                {numeroDoPedido(l.numero)} · {l.parcela}/{l.de}
              </Link>
              <SituacaoTitulo l={l} t={t} />
            </div>
            <p className="truncate text-muted-foreground">{l.cliente_nome}</p>
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground tabular-nums">{dataDoTitulo(l)}</span>
              <span className="font-medium tabular-nums">{comoMoeda(l.valor_cents, "BRL")}</span>
            </div>
            {podeDarBaixa && (
              <div className="pt-1">
                {l.baixado_em ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => abrirAcao("estorno", l)}
                  >
                    {t("Estornar")}
                  </Button>
                ) : (
                  <Button size="sm" variant="outline" onClick={() => abrirAcao("baixa", l)}>
                    {t("Dar baixa")}
                  </Button>
                )}
              </div>
            )}
          </div>
        )}
        table={
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  <TableHead>{t("Vencimento")}</TableHead>
                  <TableHead>{t("Cliente")}</TableHead>
                  <TableHead>{t("Pedido")}</TableHead>
                  <TableHead>{t("Parcela")}</TableHead>
                  <TableHead className="text-right">{t("Valor")}</TableHead>
                  <TableHead>{t("Situação")}</TableHead>
                  {podeDarBaixa && <TableHead>{t("Ação")}</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {linhas.map((l, i) => (
                  <TableRow key={`${l.order_id}-${l.parcela}-${i}`}>
                    <TableCell className="text-muted-foreground">
                      {dataDoTitulo(l)}
                      {l.avista && <span className="ml-1 text-xs">{t("(à vista)")}</span>}
                    </TableCell>
                    <TableCell>{l.cliente_nome}</TableCell>
                    <TableCell>
                      <Link
                        href={`/app/pedidos/${l.order_id}`}
                        className="font-medium text-primary underline-offset-4 hover:underline"
                      >
                        {numeroDoPedido(l.numero)}
                      </Link>
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {l.parcela}/{l.de}
                    </TableCell>
                    <TableCell className="text-right font-medium tabular-nums">
                      {comoMoeda(l.valor_cents, "BRL")}
                    </TableCell>
                    <TableCell>
                      <SituacaoTitulo l={l} t={t} />
                    </TableCell>
                    {podeDarBaixa && (
                      <TableCell>
                        {l.baixado_em ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => abrirAcao("estorno", l)}
                          >
                            {t("Estornar")}
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => abrirAcao("baixa", l)}
                          >
                            {t("Dar baixa")}
                          </Button>
                        )}
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        }
      />

      <div className="space-y-1">
        <p className="text-xs text-muted-foreground" data-testid="titulos-nota-fonte">
          {t(
            "Considera apenas as baixas registradas nesta aba (parcelas). Os Indicadores usam outra fonte (recebimentos do Financeiro).",
          )}
        </p>
        <p className="text-xs text-muted-foreground">
          {t(
            "Títulos derivados das parcelas do pedido; sem condição parcelada, o vencimento é a emissão.",
          )}
        </p>
      </div>

      <Dialog
        open={!!acao}
        onOpenChange={(o) => {
          if (!o) fecharAcao();
        }}
      >
        <DialogContent>
          {acao ? (
            <>
              <DialogHeader>
                <DialogTitle>
                  {acao.tipo === "baixa" ? t("Dar baixa") : t("Estornar baixa")}
                </DialogTitle>
                <DialogDescription>
                  {acao.tipo === "baixa"
                    ? t("Confira os dados antes de registrar o recebimento.")
                    : t(
                        "Esta ação desfaz o recebimento registrado e o título volta a ficar em aberto.",
                      )}
                </DialogDescription>
              </DialogHeader>

              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                <dt className="text-muted-foreground">{t("Cliente")}</dt>
                <dd data-testid="dialog-cliente">{acao.titulo.cliente_nome}</dd>
                <dt className="text-muted-foreground">{t("Pedido")}</dt>
                <dd data-testid="dialog-pedido">{numeroDoPedido(acao.titulo.numero)}</dd>
                <dt className="text-muted-foreground">{t("Parcela")}</dt>
                <dd data-testid="dialog-parcela">
                  {acao.titulo.parcela}/{acao.titulo.de}
                </dd>
                <dt className="text-muted-foreground">{t("Vencimento")}</dt>
                <dd data-testid="dialog-vencimento">{dataDoTitulo(acao.titulo)}</dd>
                <dt className="text-muted-foreground">{t("Valor")}</dt>
                <dd data-testid="dialog-valor" className="font-medium tabular-nums">
                  {comoMoeda(acao.titulo.valor_cents, "BRL")}
                </dd>
              </dl>

              {acao.tipo === "baixa" ? (
                <div className="space-y-1.5">
                  <Label htmlFor="titulo-observacao">{t("Observação (opcional)")}</Label>
                  <Textarea
                    id="titulo-observacao"
                    value={observacao}
                    maxLength={500}
                    rows={3}
                    disabled={enviando}
                    onChange={(e) => setObservacao(e.target.value)}
                  />
                </div>
              ) : null}

              {erroAcao ? (
                <p role="alert" className="whitespace-pre-line text-sm text-destructive">
                  {erroAcao}
                </p>
              ) : null}

              <DialogFooter>
                <Button variant="ghost" disabled={enviando} onClick={fecharAcao}>
                  {t("Cancelar")}
                </Button>
                <Button disabled={enviando} onClick={() => void confirmarAcao()}>
                  {acao.tipo === "baixa"
                    ? enviando
                      ? t("Registrando…")
                      : t("Registrar recebimento")
                    : enviando
                      ? t("Estornando…")
                      : t("Estornar")}
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
