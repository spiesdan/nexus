"use client";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import { useT } from "@/hooks/i18n/useT";
import { comoMoeda } from "@/lib/format/moeda";
import type { ItemDoPedido } from "@/lib/schemas/pedidos";
import { NexusEmptyState } from "@/components/nexus-ui/feedback/NexusEmptyState";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ArrowsClockwise, ChartBar, Lightbulb, Storefront } from "@/lib/ui/icons";

interface ProdutoAgregado {
  nome: string;
  codigo: string;
  qtd: number;
  total: number;
  ultimaCompra: string;
  primeiraCompra: string;
  dias: string[];
}

interface SugestaoDeReposicao {
  nome: string;
  codigo: string;
  cicloDias: number;
  diasDesde: number;
  venceEm: number;
  qtdSugerida: number;
}

const MS_POR_DIA = 24 * 60 * 60 * 1000;

function emDias(a: string, b: string): number {
  return Math.round((Date.parse(b) - Date.parse(a)) / MS_POR_DIA);
}

/**
 * Aba PRODUTOS do 360°: o que o cliente compra, agregado dos itens dos
 * pedidos recentes (não-cancelados). Cap de 5 pedidos detalhados — agregado
 * de recompra, não auditoria item a item.
 *
 * As duas análises abaixo (reposição e mix/risco) são CALCULADAS do mesmo
 * histórico — nenhuma chamada de IA, nenhum número inventado. O rótulo diz de
 * onde vem o resultado para não parecer palpite.
 */
export function ProdutosDoContato({ contactId }: { contactId: string }) {
  const t = useT();
  const [reposicaoAberta, setReposicaoAberta] = useState(false);
  const [mixAberto, setMixAberto] = useState(false);
  const pedidos = useQuery({
    queryKey: ["contato", contactId, "pedidos"],
    queryFn: () =>
      apiClient
        .get<{ data: { id: string; status: string }[] }>(
          `/api/v1/commercial-orders?contact_id=${contactId}`,
        )
        .then((r) => (Array.isArray(r.data) ? r.data : [])),
  });

  const alvos = (pedidos.data ?? [])
    .filter((p) => p.status !== "cancelado")
    .slice(0, 5)
    .map((p) => p.id);

  const itens = useQuery({
    queryKey: ["contato", contactId, "produtos", alvos.join(",")],
    enabled: alvos.length > 0,
    queryFn: async () => {
      const todos: (ItemDoPedido & { dia: string })[] = [];
      for (const id of alvos) {
        const corpo = await apiClient.get<{
          data: { itens: ItemDoPedido[]; created_at: string };
        }>(`/api/v1/commercial-orders/${id}`);
        for (const item of corpo.data.itens ?? []) {
          todos.push({ ...item, dia: corpo.data.created_at.slice(0, 10) });
        }
      }
      return todos;
    },
  });

  const lista = useMemo(() => {
    const agregados = new Map<string, ProdutoAgregado>();
    for (const item of itens.data ?? []) {
      const atual = agregados.get(item.produto_nome) ?? {
        nome: item.produto_nome,
        codigo: item.produto_codigo,
        qtd: 0,
        total: 0,
        ultimaCompra: item.dia,
        primeiraCompra: item.dia,
        dias: [],
      };
      atual.qtd += item.quantidade;
      atual.total += item.subtotal_cents;
      if (item.dia > atual.ultimaCompra) atual.ultimaCompra = item.dia;
      if (item.dia < atual.primeiraCompra) atual.primeiraCompra = item.dia;
      if (!atual.dias.includes(item.dia)) atual.dias.push(item.dia);
      agregados.set(item.produto_nome, atual);
    }
    return [...agregados.values()].sort((a, b) => b.total - a.total);
  }, [itens.data]);

  const reposicao = useMemo<SugestaoDeReposicao[]>(() => {
    const hoje = new Date().toISOString().slice(0, 10);
    return lista
      .filter((p) => p.dias.length >= 2)
      .map((p) => {
        const dias = [...p.dias].sort();
        const primeiro = dias[0]!;
        const ultimo = dias[dias.length - 1]!;
        const ciclo = dias.length > 1 ? emDias(primeiro, ultimo) / (dias.length - 1) : 0;
        const desde = emDias(ultimo, hoje);
        const cicloArredondado = Math.max(1, Math.round(ciclo));
        const qtdPorCompra = p.qtd / p.dias.length;
        return {
          nome: p.nome,
          codigo: p.codigo,
          cicloDias: cicloArredondado,
          diasDesde: desde,
          venceEm: cicloArredondado - desde,
          qtdSugerida: Math.max(1, Math.ceil(qtdPorCompra)),
        };
      })
      .filter((s) => s.venceEm <= 7)
      .sort((a, b) => a.venceEm - b.venceEm);
  }, [lista]);

  const mix = useMemo(() => {
    const total = lista.reduce((s, p) => s + p.total, 0);
    const top = lista[0] ?? null;
    const fatiaDoTopo = top && total > 0 ? top.total / total : 0;
    const risco =
      lista.length === 0
        ? "sem-dados"
        : fatiaDoTopo >= 0.5 || lista.length === 1
          ? "alto"
          : fatiaDoTopo >= 0.35
            ? "medio"
            : "baixo";
    return { total, top, fatiaDoTopo, risco, skus: lista.length };
  }, [lista]);

  if (pedidos.isLoading || itens.isLoading) return <Skeleton className="h-40 w-full" />;
  if (pedidos.isError || itens.isError) {
    return (
      <p className="rounded-lg border border-border bg-surface p-6 text-center text-sm text-muted-foreground">
        {t("Não foi possível ler os produtos agora.")}
      </p>
    );
  }

  if (lista.length === 0) {
    return (
      <NexusEmptyState
        icon={Storefront}
        headline={t("Nenhum produto detalhado")}
        subcopy={t("Os itens aparecem aqui a partir dos pedidos do cliente.")}
        primary={{ label: t("Ver pedidos"), href: "/app/pedidos" }}
      />
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={() => setReposicaoAberta(true)}>
          <ArrowsClockwise size={16} weight="bold" aria-hidden />
          {t("Sugerir reposição")}
        </Button>
        <Button variant="outline" size="sm" onClick={() => setMixAberto(true)}>
          <ChartBar size={16} weight="bold" aria-hidden />
          {t("Analisar mix e risco")}
        </Button>
      </div>

      <ul className="divide-y rounded-lg border border-border bg-surface hover-raise">
        {lista.map((p) => (
          <li key={p.nome} className="flex items-center gap-4 p-3 text-sm">
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium text-text">{p.nome}</p>
              <p className="text-xs text-muted-foreground">
                {p.qtd} {t("un. no total · última compra")} {p.ultimaCompra}
              </p>
            </div>
            <p className="font-medium text-text tabular-nums">{comoMoeda(p.total, "BRL")}</p>
          </li>
        ))}
      </ul>

      <Dialog open={reposicaoAberta} onOpenChange={setReposicaoAberta}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Lightbulb size={18} weight="bold" aria-hidden />
              {t("Sugerir reposição")}
            </DialogTitle>
            <DialogDescription>
              {t(
                "Calculado do intervalo real entre as compras deste cliente. Não é palpite de IA: cada linha mostra o ciclo e há quantos dias ele comprou.",
              )}
            </DialogDescription>
          </DialogHeader>
          {reposicao.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t(
                "Nenhum produto com histórico suficiente para calcular um ciclo (precisa de pelo menos duas compras).",
              )}
            </p>
          ) : (
            <ul className="divide-y rounded-lg border border-border">
              {reposicao.map((s) => (
                <li key={s.nome} className="flex items-center gap-3 p-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-text">{s.nome}</p>
                    <p className="text-xs text-muted-foreground">
                      {t("ciclo de")} {s.cicloDias}d · {t("comprou há")} {s.diasDesde}d
                    </p>
                  </div>
                  <Badge variant={s.venceEm <= 0 ? "warning" : "neutral"}>
                    {s.venceEm <= 0 ? t("atrasado") : `${t("em")} ${s.venceEm}d`}
                  </Badge>
                  <span className="tabular-nums font-medium">{s.qtdSugerida} un.</span>
                </li>
              ))}
            </ul>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={mixAberto} onOpenChange={setMixAberto}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ChartBar size={18} weight="bold" aria-hidden />
              {t("Mix e risco da carteira do cliente")}
            </DialogTitle>
            <DialogDescription>
              {t(
                "Concentração calculada dos últimos pedidos. Categoria de produto não entra porque o cadastro do Nexus não tem esse campo preenchido.",
              )}
            </DialogDescription>
          </DialogHeader>
          <dl className="grid grid-cols-2 gap-4 text-sm">
            <div>
              <dt className="text-xs text-muted-foreground uppercase">{t("SKUs comprados")}</dt>
              <dd className="mt-1 text-lg font-semibold tabular-nums">{mix.skus}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground uppercase">{t("Valor analisado")}</dt>
              <dd className="mt-1 text-lg font-semibold tabular-nums">
                {comoMoeda(mix.total, "BRL")}
              </dd>
            </div>
            <div className="col-span-2">
              <dt className="text-xs text-muted-foreground uppercase">{t("Produto principal")}</dt>
              <dd className="mt-1">
                {mix.top ? (
                  <>
                    <span className="font-medium">{mix.top.nome}</span>
                    <span className="text-muted-foreground">
                      {" "}
                      · {Math.round(mix.fatiaDoTopo * 100)}% {t("do valor")}
                    </span>
                  </>
                ) : (
                  "—"
                )}
              </dd>
            </div>
            <div className="col-span-2">
              <dt className="text-xs text-muted-foreground uppercase">{t("Risco de concentração")}</dt>
              <dd className="mt-1 flex items-center gap-2">
                <Badge
                  variant={
                    mix.risco === "alto" ? "warning" : mix.risco === "medio" ? "info" : "success"
                  }
                >
                  {mix.risco === "alto"
                    ? t("Alto")
                    : mix.risco === "medio"
                      ? t("Médio")
                      : t("Baixo")}
                </Badge>
                <span className="text-sm text-muted-foreground">
                  {mix.risco === "alto"
                    ? t("Mais de metade do faturamento vem de um único produto.")
                    : t("A compra está distribuída entre os produtos do histórico.")}
                </span>
              </dd>
            </div>
          </dl>
        </DialogContent>
      </Dialog>
    </div>
  );
}
