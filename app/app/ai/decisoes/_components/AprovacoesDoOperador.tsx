"use client";

import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { NexusConfirmDialog } from "@/components/nexus-ui/forms/NexusConfirmDialog";
import { NexusEmptyState } from "@/components/nexus-ui/feedback/NexusEmptyState";
import { NexusErrorState } from "@/components/nexus-ui/feedback/NexusErrorState";
import { nexusToast as toast } from "@/components/nexus-ui/feedback/nexus-toast";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { useT } from "@/hooks/i18n/useT";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import {
  aprovarAprovacao,
  classificarFalhaDeDecisao,
  listarAprovacoesPendentes,
  rejeitarAprovacao,
  type AprovacaoPendente,
} from "@/lib/ai/aprovacoes-ui";
import { ShieldCheck } from "@/lib/ui/icons";

type TipoDeDecisao = "aprovar" | "rejeitar";

interface DecisaoAberta {
  tipo: TipoDeDecisao;
  item: AprovacaoPendente;
}

const CHAVE_DA_FILA = ["ai-aprovacoes-pendentes"] as const;

/**
 * O relógio fora do corpo do componente — `Date.now()` no render é impuro e o
 * lint (`react-hooks/purity`) reprova.
 */
function agoraMs(): number {
  return Date.now();
}

function seloDoItem(item: AprovacaoPendente, expirado: boolean): {
  texto: string;
  variante: "warning" | "neutral" | "success" | "error";
} {
  if (expirado || item.status === "expired") return { texto: "Expirado", variante: "neutral" };
  if (item.status === "executed") return { texto: "Executado", variante: "success" };
  if (item.status === "rejected") return { texto: "Rejeitado", variante: "neutral" };
  if (item.status === "failed") return { texto: "Falhou", variante: "error" };
  // `approved` é transitório: a execução acontece na sequência e o estado
  // final exibido é Executado ou Falhou.
  return { texto: "Pendente", variante: "warning" };
}

/**
 * Seção "Aprovações do Operador" (B-7 / T4-9).
 *
 * A fila de aprovação por passo de capability `critico`: uma decisão humana
 * por item, sem aprovação em lote, sem edição de argumentos e sem exibir
 * `args`/PII. Os textos são os do parecer de Produto (verbatim) e os dados
 * vêm do contrato de `lib/ai/aprovacoes-ui`.
 */
export function AprovacoesDoOperador() {
  const t = useT();
  const tagDoIdioma = useTagDeIdioma();
  const qc = useQueryClient();
  const [decisaoAberta, setDecisaoAberta] = useState<DecisaoAberta | null>(null);
  const emVoo = useRef(false);

  const q = useQuery({
    queryKey: CHAVE_DA_FILA,
    queryFn: listarAprovacoesPendentes,
  });

  const decidir = useMutation({
    mutationFn: async (decisao: DecisaoAberta) =>
      decisao.tipo === "aprovar"
        ? { tipo: "aprovar" as const, resultado: await aprovarAprovacao(decisao.item.id) }
        : { tipo: "rejeitar" as const, resultado: await rejeitarAprovacao(decisao.item.id) },
    onSuccess: (resposta) => {
      if (resposta.tipo === "aprovar") {
        const status = (resposta.resultado as { status?: string }).status;
        if (status === "executed") {
          toast.success(t("Passo aprovado e executado."));
        } else {
          toast.error(
            t(
              "O passo foi aprovado, mas a execução falhou. A decisão e a falha ficam registradas na auditoria.",
            ),
          );
        }
      } else {
        toast.success(t("Passo rejeitado. Nada foi executado."));
      }
      setDecisaoAberta(null);
      void qc.invalidateQueries({ queryKey: CHAVE_DA_FILA });
    },
    onError: (erro) => {
      const falha = classificarFalhaDeDecisao(erro);
      if (falha === "expirado") {
        toast.warning(t("O prazo terminou: este passo não será executado."));
      } else if (falha === "conflito") {
        toast.warning(
          t("Este passo expirou ou já foi decidido por outra pessoa. A lista foi atualizada."),
        );
      } else if (falha === "sem_permissao") {
        toast.error(t("Você não tem permissão para decidir este passo."));
      } else {
        showApiError(erro);
      }
      setDecisaoAberta(null);
      if (falha === "expirado" || falha === "conflito") {
        void qc.invalidateQueries({ queryKey: CHAVE_DA_FILA });
      }
    },
  });

  async function confirmarDecisao() {
    const atual = decisaoAberta;
    if (!atual || emVoo.current) return;
    emVoo.current = true;
    try {
      await decidir.mutateAsync(atual);
    } catch {
      // O feedback e o fechamento da confirmação são tratados no onError.
    } finally {
      emVoo.current = false;
    }
  }

  function abrirDecisao(tipo: TipoDeDecisao, item: AprovacaoPendente) {
    if (decidir.isPending) return;
    setDecisaoAberta({ tipo, item });
  }

  function fecharDecisao(aberto: boolean) {
    // Enquanto a decisão está em voo, o diálogo não fecha (inclui o segundo
    // clique antes de o React re-renderizar o botão como busy).
    if (!aberto && !decidir.isPending && !emVoo.current) setDecisaoAberta(null);
  }

  function formatarData(iso: string): string {
    const data = new Date(iso);
    if (Number.isNaN(data.getTime())) return "—";
    return new Intl.DateTimeFormat(tagDoIdioma, {
      dateStyle: "short",
      timeStyle: "short",
    }).format(data);
  }

  const agora = agoraMs();
  const itens = q.data ?? [];

  return (
    <section aria-labelledby="aprovacoes-operador-titulo" className="space-y-3">
      <div>
        <h2 id="aprovacoes-operador-titulo" className="text-lg font-semibold text-text">
          {t("Aprovações do Operador")}
        </h2>
        <p className="text-sm text-pretty text-muted-foreground">
          {t(
            "Cada passo crítico pedido pelo Operador espera a sua decisão. Aprovar executa somente aquele passo, uma única vez.",
          )}
        </p>
      </div>

      {q.isLoading ? (
        <div className="space-y-2" data-testid="aprovacoes-carregando" aria-busy="true">
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
        </div>
      ) : q.isError ? (
        <NexusErrorState
          title={t("Não foi possível carregar as aprovações")}
          description={t("Nada foi aprovado nem rejeitado. Tente novamente.")}
          onRetry={() => void q.refetch()}
        />
      ) : itens.length === 0 ? (
        <NexusEmptyState
          icon={ShieldCheck}
          headline={t("Nenhuma aprovação pendente")}
          subcopy={t(
            "Nada do Operador está esperando decisão agora. Quando ele pedir uma ação crítica, o passo aparece aqui antes de executar.",
          )}
        />
      ) : (
        <ul className="space-y-3">
          {itens.map((item) => {
            const expirado = item.status === "pending" && Date.parse(item.expires_at) <= agora;
            const podeDecidir = !expirado && item.status === "pending";
            const rotulo = item.rotulo || item.tool_name;
            const agente = item.agent_name?.trim()
              ? item.agent_name
              : t("Agente não identificado");
            const resumo = item.resumo?.trim()
              ? item.resumo
              : t("Sem detalhes adicionais.");
            const selo = seloDoItem(item, expirado);

            return (
              <li key={item.id}>
                <Card className="space-y-3 p-4" data-testid={`aprovacao-${item.id}`}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs text-muted-foreground">{t("Ação")}</p>
                      <h3 className="text-base font-semibold text-text">{rotulo}</h3>
                      <code className="text-xs text-muted-foreground">{item.tool_name}</code>
                    </div>
                    <Badge variant={selo.variante}>{t(selo.texto)}</Badge>
                  </div>

                  <p className="text-sm text-text">{item.explicacao}</p>

                  <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                    <div>
                      <dt className="text-xs text-muted-foreground">{t("Agente")}</dt>
                      <dd className="text-text">{agente}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">{t("Pedido em")}</dt>
                      <dd className="text-text">{formatarData(item.requested_at)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">{t("Decidir até")}</dt>
                      <dd className="text-text">{formatarData(item.expires_at)}</dd>
                    </div>
                    <div className="sm:col-span-2">
                      <dt className="text-xs text-muted-foreground">
                        {t("Resumo do pedido (sem dados pessoais)")}
                      </dt>
                      <dd className="text-text">{resumo}</dd>
                    </div>
                  </dl>

                  {podeDecidir ? (
                    <>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          aria-label={`${t("Aprovar e executar")}: ${rotulo} (${agente})`}
                          disabled={decidir.isPending}
                          onClick={() => abrirDecisao("aprovar", item)}
                        >
                          {t("Aprovar e executar")}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          aria-label={`${t("Rejeitar")}: ${rotulo} (${agente})`}
                          disabled={decidir.isPending}
                          onClick={() => abrirDecisao("rejeitar", item)}
                        >
                          {t("Rejeitar")}
                        </Button>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {t(
                          "Aprovar executa somente este passo, uma única vez. Outros passos críticos exigem aprovação própria.",
                        )}
                      </p>
                    </>
                  ) : expirado || item.status === "expired" ? (
                    <p className="text-sm text-muted-foreground">
                      {t("Expirado: este passo não será executado.")}
                    </p>
                  ) : null}
                </Card>
              </li>
            );
          })}
        </ul>
      )}

      <p className="text-xs text-muted-foreground">
        {t(
          "As decisões e execuções ficam registradas na Auditoria. Passos que expiram não são executados.",
        )}
      </p>

      {decisaoAberta?.tipo === "aprovar" ? (
        <NexusConfirmDialog
          aberto
          aoFechar={fecharDecisao}
          title={t("Aprovar e executar este passo?")}
          confirmLabel={t("Aprovar e executar")}
          busyLabel={t("Executando…")}
          cancelLabel={t("Cancelar")}
          danger={false}
          busy={decidir.isPending}
          onConfirm={confirmarDecisao}
        >
          <div className="space-y-2 text-sm">
            <p>
              {t("Ação")}: {decisaoAberta.item.rotulo || decisaoAberta.item.tool_name} (
              {decisaoAberta.item.tool_name})
            </p>
            <p>
              {t("Agente")}:{" "}
              {decisaoAberta.item.agent_name?.trim()
                ? decisaoAberta.item.agent_name
                : t("Agente não identificado")}
            </p>
            <p>
              {t("Resumo do pedido (sem dados pessoais)")}:{" "}
              {decisaoAberta.item.resumo?.trim()
                ? decisaoAberta.item.resumo
                : t("Sem detalhes adicionais.")}
            </p>
            <p className="rounded-lg bg-warning-bg p-2 text-warning-fg">
              {t(
                "Aprovar executa este passo agora, uma única vez. Outros passos críticos do mesmo pedido continuam pendentes e precisam de aprovação própria.",
              )}
            </p>
            <p className="text-xs text-muted-foreground">
              {t("A decisão fica registrada na auditoria com o seu usuário.")}
            </p>
          </div>
        </NexusConfirmDialog>
      ) : null}

      {decisaoAberta?.tipo === "rejeitar" ? (
        <NexusConfirmDialog
          aberto
          aoFechar={fecharDecisao}
          title={t("Rejeitar este passo?")}
          confirmLabel={t("Rejeitar")}
          busyLabel={t("Rejeitando…")}
          cancelLabel={t("Cancelar")}
          danger
          busy={decidir.isPending}
          onConfirm={confirmarDecisao}
        >
          <div className="space-y-2 text-sm">
            <p>
              {t("Ação")}: {decisaoAberta.item.rotulo || decisaoAberta.item.tool_name} (
              {decisaoAberta.item.tool_name})
            </p>
            <p>
              {t("Agente")}:{" "}
              {decisaoAberta.item.agent_name?.trim()
                ? decisaoAberta.item.agent_name
                : t("Agente não identificado")}
            </p>
            <p className="rounded-lg bg-warning-bg p-2 text-warning-fg">
              {t(
                "Rejeitar encerra este pedido sem executar: nada é enviado nem alterado. Se precisar, o Operador terá de pedir de novo.",
              )}
            </p>
          </div>
        </NexusConfirmDialog>
      ) : null}
    </section>
  );
}
