"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import { NexusCardsSkeleton } from "@/components/nexus-ui/feedback/NexusSkeleton";
import { nexusToast } from "@/components/nexus-ui/feedback/nexus-toast";
import { NexusEmptyState } from "@/components/nexus-ui/feedback/NexusEmptyState";
import { NexusErrorState } from "@/components/nexus-ui/feedback/NexusErrorState";
import { NexusPageHeader } from "@/components/nexus-ui/layout/NexusPageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import { ROLE_RANK } from "@/lib/auth/types";
import type {
  CategoriaCorrecaoUf,
  ItemCorrecaoUf,
  ResumoPlanoCorrecaoUf,
} from "@/lib/contacts/planejar-correcao-uf";
import { ArrowsClockwise, CheckCircle, Flag, ListChecks, Warning } from "@/lib/ui/icons";

/**
 * Tela do gerente para a correção de UF dos contatos.
 *
 * ─── O que a tela promete, e o que ela NÃO decide ─────────────────────────
 *
 * A regra (nome único do IBGE, CEP só para homônimo, NF-e como barreira, LGPD
 * primeiro) vive em `lib/contacts/planejar-correcao-uf.ts` e é aplicada no
 * servidor. Aqui só se mostra o ensaio, se pede confirmação humana e se lê o
 * histórico. O hash exibido é o MESMO que a rota de aplicação exige de volta;
 * se o cadastro mudar até o clique, o servidor recusa com 409 e a tela pede
 * um novo ensaio em vez de esconder o erro.
 *
 * ─── Nada é aplicado sem revisão ───────────────────────────────────────────
 *
 * O botão de aplicar só existe quando há corrigíveis, o diálogo mostra o hash
 * e a contagem, e o envio fica desabilitado até o gestor marcar a confirmação.
 * Homônimo não é escolhido no chute: o botão confirma a UF atual que o
 * operador conhece, e a confirmação pode ser revogada no histórico.
 */

type EstadoCarga = "carregando" | "erro" | "ok";
type EstadoEnsaio = "ocioso" | "carregando" | "erro" | "ok";

type Resumo = ResumoPlanoCorrecaoUf & { confirmados?: number };

interface EnsaioResposta {
  hash: string;
  resumo: Resumo;
  itens: ItemCorrecaoUf[];
  total_contatos: number;
  gerado_em: string;
}

interface AplicacaoResposta {
  lote_id: string | null;
  aplicados: number;
  pulados: unknown[];
  resumo: Resumo;
}

interface LoteUf {
  id: string;
  plano_hash: string;
  resumo: Resumo | null;
  aplicados: number;
  pulados: number;
  aplicado_em: string;
  criado_por: string | null;
  revertido_em: string | null;
  revertido_por: string | null;
}

interface DecisaoUf {
  id: string;
  lote_id: string | null;
  contact_id: string;
  tipo: string;
  de: string | null;
  para: string | null;
  uf_confirmada: string | null;
  regra: string | null;
  prova: unknown;
  motivo: string | null;
  estado: string;
  ator_user_id: string | null;
  em: string;
  revertida_em: string | null;
  revertida_por: string | null;
  revogada_em: string | null;
  revogada_por: string | null;
}

interface HistoricoResposta {
  lotes: LoteUf[];
  decisoes: DecisaoUf[];
}

interface CorrecaoLegado {
  id: string;
  contact_id: string | null;
  contact_cidade: string | null;
  uf_atual: string | null;
  antes: string | null;
  depois: string | null;
  estado: string;
  pode_reverter: boolean;
  ator_user_id: string | null;
  criado_em: string;
}

interface LegadoResposta {
  correcoes: CorrecaoLegado[];
}

type AcaoPendente =
  | { tipo: "aplicar" }
  | { tipo: "homonimo"; item: ItemCorrecaoUf }
  | { tipo: "lote"; lote: LoteUf }
  | { tipo: "decisao"; decisao: DecisaoUf }
  | { tipo: "confirmacao"; decisao: DecisaoUf }
  | { tipo: "legado"; correcao: CorrecaoLegado };

const ORDEM_CATEGORIAS: CategoriaCorrecaoUf[] = [
  "corrigivel",
  "revisar_homonimo",
  "revisar_sem_prova",
  "barrado_nota",
  "fora",
];

const INFO_CATEGORIA: Record<
  CategoriaCorrecaoUf,
  { secao: string; rotulo: string; variante: "success" | "warning" | "error" | "neutral" }
> = {
  corrigivel: { secao: "Corrigíveis", rotulo: "Corrigível", variante: "success" },
  revisar_homonimo: {
    secao: "Homônimos para revisar",
    rotulo: "Revisar homônimo",
    variante: "warning",
  },
  revisar_sem_prova: {
    secao: "Revisar sem prova",
    rotulo: "Revisar sem prova",
    variante: "warning",
  },
  barrado_nota: { secao: "Barrados por NF-e", rotulo: "Barrado por NF-e", variante: "error" },
  fora: { secao: "Fora (LGPD ou mesclados)", rotulo: "Fora", variante: "neutral" },
};

function erroLegivel(erro: unknown): string {
  if (erro instanceof ApiError && erro.message.trim()) return erro.message;
  return "Não foi possível concluir a ação. Tente de novo em instantes.";
}

function formatarDataHora(iso: string | null | undefined, tag: string): string {
  if (!iso) return "—";
  const data = new Date(iso);
  if (Number.isNaN(data.getTime())) return "—";
  return data.toLocaleString(tag, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function curtoId(id: string | null | undefined): string {
  if (!id) return "—";
  return id.slice(0, 8);
}

function ufOuVazia(uf: string | null | undefined): string {
  const valor = (uf ?? "").trim().toUpperCase();
  return valor.length > 0 ? valor : "vazia";
}

function regraLegivel(regra: string | null | undefined): string | null {
  if (!regra) return null;
  if (regra === "nome_unico_ibge") return "Nome único do IBGE";
  if (regra === "cep_viacep") return "CEP (ViaCEP)";
  return regra;
}

function statusDoLegado(estado: string): {
  texto: string;
  variante: "success" | "warning" | "error" | "neutral";
} {
  switch (estado) {
    case "revertivel":
      return { texto: "Pode reverter", variante: "success" };
    case "fora_nota":
      return { texto: "Bloqueado por NF-e", variante: "error" };
    case "divergente":
      return { texto: "Cadastro mudou desde a correção", variante: "warning" };
    case "contato_nao_encontrado":
      return { texto: "Contato não encontrado", variante: "neutral" };
    default:
      return { texto: estado, variante: "neutral" };
  }
}

function textoLocalDoItem(item: ItemCorrecaoUf, t: (texto: string) => string): string {
  if (item.categoria === "fora" && !item.cidade) return t("Dados protegidos pela LGPD");
  const cidade = item.cidade?.trim() || t("Cidade não informada");
  const uf = item.ufAtual?.trim();
  return uf ? `${cidade}/${uf}` : `${cidade} · ${t("UF vazia")}`;
}

function ResumoCartao({
  rotulo,
  valor,
  testId,
}: {
  rotulo: string;
  valor: string;
  testId: string;
}) {
  return (
    <div className="rounded-xl border border-border bg-surface p-3" data-testid={testId}>
      <dt className="text-xs text-muted-foreground">{rotulo}</dt>
      <dd className="mt-1 text-xl font-medium text-text tabular-nums">{valor}</dd>
    </div>
  );
}

export function CorrigirUfClient() {
  const t = useT();
  const tagDoIdioma = useTagDeIdioma();
  const { user, activeOrg } = useAuth();
  const podeGerenciar = Boolean(
    user.is_platform_admin || (activeOrg && ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager),
  );

  const numero = useMemo(
    () => (n: number) => new Intl.NumberFormat(tagDoIdioma).format(n),
    [tagDoIdioma],
  );

  const [historico, setHistorico] = useState<HistoricoResposta>({ lotes: [], decisoes: [] });
  const [estadoHistorico, setEstadoHistorico] = useState<EstadoCarga>("carregando");
  const [legado, setLegado] = useState<CorrecaoLegado[]>([]);
  const [estadoLegado, setEstadoLegado] = useState<EstadoCarga>("carregando");

  const [ensaio, setEnsaio] = useState<EnsaioResposta | null>(null);
  const [estadoEnsaio, setEstadoEnsaio] = useState<EstadoEnsaio>("ocioso");
  const [erroEnsaio, setErroEnsaio] = useState<string | null>(null);
  const [resultado, setResultado] = useState<AplicacaoResposta | null>(null);

  const [acao, setAcao] = useState<AcaoPendente | null>(null);
  const [aplicacaoConfirmada, setAplicacaoConfirmada] = useState(false);
  const [motivoConfirmacao, setMotivoConfirmacao] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [erroAcao, setErroAcao] = useState<string | null>(null);
  const [erroCodigo, setErroCodigo] = useState<string | null>(null);

  const carregarHistorico = useCallback(async () => {
    setEstadoHistorico("carregando");
    try {
      const resp = await apiClient.get<{ data: HistoricoResposta }>(
        "/api/v1/contacts/uf/historico",
      );
      setHistorico({
        lotes: Array.isArray(resp.data?.lotes) ? resp.data.lotes : [],
        decisoes: Array.isArray(resp.data?.decisoes) ? resp.data.decisoes : [],
      });
      setEstadoHistorico("ok");
    } catch {
      setEstadoHistorico("erro");
    }
  }, []);

  const carregarLegado = useCallback(async () => {
    setEstadoLegado("carregando");
    try {
      const resp = await apiClient.get<{ data: LegadoResposta }>("/api/v1/contacts/uf/legado");
      setLegado(Array.isArray(resp.data?.correcoes) ? resp.data.correcoes : []);
      setEstadoLegado("ok");
    } catch {
      setEstadoLegado("erro");
    }
  }, []);

  useEffect(() => {
    if (!podeGerenciar) return;
    void carregarHistorico();
    void carregarLegado();
  }, [podeGerenciar, carregarHistorico, carregarLegado]);

  function esquecerPlano() {
    setEnsaio(null);
    setEstadoEnsaio("ocioso");
    setErroEnsaio(null);
    setAplicacaoConfirmada(false);
  }

  function abrirAcao(proxima: AcaoPendente) {
    setErroAcao(null);
    setErroCodigo(null);
    setAplicacaoConfirmada(false);
    setMotivoConfirmacao("");
    setAcao(proxima);
  }

  function fecharAcao() {
    if (enviando) return;
    setAcao(null);
    setErroAcao(null);
    setErroCodigo(null);
    setAplicacaoConfirmada(false);
    setMotivoConfirmacao("");
  }

  async function gerarEnsaio() {
    if (!podeGerenciar) return;
    setEstadoEnsaio("carregando");
    setErroEnsaio(null);
    setResultado(null);
    try {
      const resp = await apiClient.post<{ data: EnsaioResposta }>("/api/v1/contacts/uf/ensaio", {});
      setEnsaio(resp.data);
      setEstadoEnsaio("ok");
    } catch (erro) {
      setEnsaio(null);
      setEstadoEnsaio("erro");
      setErroEnsaio(erroLegivel(erro));
    }
  }

  async function confirmarAcao() {
    if (!acao || enviando) return;
    if (acao.tipo === "aplicar" && (!ensaio || !aplicacaoConfirmada)) return;

    setEnviando(true);
    setErroAcao(null);
    setErroCodigo(null);

    try {
      if (acao.tipo === "aplicar") {
        if (!ensaio) return;
        const resp = await apiClient.post<{ data: AplicacaoResposta }>(
          "/api/v1/contacts/uf/correcao",
          { hash: ensaio.hash, confirmado: true },
        );
        const dados = resp.data;
        setResultado(dados);
        nexusToast.success(
          dados.aplicados > 0
            ? t("{n} correção(ões) aplicada(s) em um lote reversível.").replace(
                "{n}",
                numero(dados.aplicados),
              )
            : t("Nenhuma correção foi aplicada."),
        );
        setAcao(null);
        esquecerPlano();
      } else if (acao.tipo === "homonimo") {
        const uf = (acao.item.ufAtual ?? "").trim().toUpperCase();
        const motivo = motivoConfirmacao.trim();
        await apiClient.post("/api/v1/contacts/uf/confirmacao", {
          contact_id: acao.item.contactId,
          uf,
          ...(motivo ? { motivo } : {}),
        });
        nexusToast.success(t("UF confirmada e registrada no histórico."));
        setAcao(null);
        setResultado(null);
        esquecerPlano();
      } else if (acao.tipo === "lote") {
        const resp = await apiClient.post<{
          data: { revertidos?: number; pulados?: unknown[] };
        }>(`/api/v1/contacts/uf/correcao/lote/${encodeURIComponent(acao.lote.id)}/reverter`, {});
        const revertidos = Number(resp.data?.revertidos ?? 0);
        const pulados = Array.isArray(resp.data?.pulados) ? resp.data.pulados.length : 0;
        nexusToast.success(
          pulados > 0
            ? t("Lote revertido: {revertidos} revertido(s) e {pulados} pulado(s).")
                .replace("{revertidos}", numero(revertidos))
                .replace("{pulados}", numero(pulados))
            : t("Lote revertido: {revertidos} contato(s).").replace(
                "{revertidos}",
                numero(revertidos),
              ),
        );
        setAcao(null);
        setResultado(null);
        esquecerPlano();
      } else if (acao.tipo === "decisao") {
        await apiClient.post(
          `/api/v1/contacts/uf/correcao/${encodeURIComponent(acao.decisao.id)}/reverter`,
          {},
        );
        nexusToast.success(t("Correção de UF revertida."));
        setAcao(null);
        setResultado(null);
        esquecerPlano();
      } else if (acao.tipo === "confirmacao") {
        await apiClient.post(
          `/api/v1/contacts/uf/confirmacao/${encodeURIComponent(acao.decisao.id)}/revogar`,
          {},
        );
        nexusToast.success(t("Confirmação de UF revogada."));
        setAcao(null);
        setResultado(null);
        esquecerPlano();
      } else {
        await apiClient.post(
          `/api/v1/contacts/uf/legado/${encodeURIComponent(acao.correcao.id)}/reverter`,
          {},
        );
        nexusToast.success(t("Correção antiga de UF revertida."));
        setAcao(null);
        setResultado(null);
        esquecerPlano();
      }

      await Promise.all([carregarHistorico(), carregarLegado()]);
    } catch (erro) {
      setErroAcao(erroLegivel(erro));
      setErroCodigo(erro instanceof ApiError ? erro.code : null);
    } finally {
      setEnviando(false);
    }
  }

  function tituloDaAcao(atual: AcaoPendente): string {
    switch (atual.tipo) {
      case "aplicar":
        return t("Aplicar {n} correções de UF?").replace(
          "{n}",
          numero(ensaio?.resumo.corrigiveis ?? 0),
        );
      case "homonimo":
        return t("Confirmar {uf} como UF correta?").replace(
          "{uf}",
          (atual.item.ufAtual ?? "").trim().toUpperCase(),
        );
      case "lote":
        return t("Reverter o lote {lote}?").replace("{lote}", curtoId(atual.lote.id));
      case "decisao":
        return t("Reverter esta correção de UF?");
      case "confirmacao":
        return t("Revogar a confirmação de UF?");
      case "legado":
        return t("Reverter a correção antiga?");
    }
  }

  function descricaoDaAcao(atual: AcaoPendente): string {
    switch (atual.tipo) {
      case "aplicar":
        return t(
          "O ensaio será gravado em um lote reversível. Só a UF dos contatos corrigíveis muda; cidade, CEP e endereço ficam intactos. Contatos com NF-e viva ou emitida não são alterados.",
        );
      case "homonimo":
        return t(
          "Use quando você sabe que o cliente de {cidade} fica em {uf}. O contato sai da fila de revisão de homônimo e a confirmação fica registrada no histórico; a UF atual não muda.",
        )
          .replace("{cidade}", atual.item.cidade?.trim() || t("cidade não informada"))
          .replace("{uf}", (atual.item.ufAtual ?? "").trim().toUpperCase());
      case "lote":
        return t(
          "Os contatos que ainda estão com a UF aplicada voltam à UF anterior. Quem mudou no meio do caminho fica fora e aparece como pulado. O lote fica marcado como revertido.",
        );
      case "decisao":
        return t(
          "A UF do contato volta de {para} para {de}. Se o cadastro mudou depois da correção, a reversão é recusada e nada é alterado.",
        )
          .replace("{para}", ufOuVazia(atual.decisao.para))
          .replace("{de}", ufOuVazia(atual.decisao.de));
      case "confirmacao":
        return t(
          "O contato volta para a fila de revisão de homônimo no próximo ensaio. A UF atual não é alterada.",
        );
      case "legado":
        return t(
          "A UF do contato em {cidade} volta de {depois} para {antes}. A reversão é recusada se houver NF-e viva ou emitida ou se a UF atual tiver mudado.",
        )
          .replace("{cidade}", atual.correcao.contact_cidade?.trim() || t("cidade não informada"))
          .replace("{depois}", ufOuVazia(atual.correcao.depois))
          .replace("{antes}", ufOuVazia(atual.correcao.antes));
    }
  }

  function rotuloConfirmar(atual: AcaoPendente): string {
    switch (atual.tipo) {
      case "aplicar":
        return t("Aplicar {n} correções").replace("{n}", numero(ensaio?.resumo.corrigiveis ?? 0));
      case "homonimo":
        return t("Confirmar UF");
      case "lote":
        return t("Reverter lote");
      case "decisao":
        return t("Reverter correção");
      case "confirmacao":
        return t("Revogar confirmação");
      case "legado":
        return t("Reverter correção antiga");
    }
  }

  function rotuloEnviando(atual: AcaoPendente): string {
    switch (atual.tipo) {
      case "aplicar":
        return t("Aplicando…");
      case "homonimo":
        return t("Confirmando…");
      case "confirmacao":
        return t("Revogando…");
      default:
        return t("Revertendo…");
    }
  }

  const gruposDoEnsaio = useMemo(() => {
    if (!ensaio) return [];
    return ORDEM_CATEGORIAS.map((categoria) => ({
      categoria,
      itens: ensaio.itens.filter((item) => item.categoria === categoria),
    })).filter((grupo) => grupo.itens.length > 0);
  }, [ensaio]);

  const temHistorico = historico.lotes.length > 0 || historico.decisoes.length > 0;

  return (
    <div className="space-y-6">
      <NexusPageHeader
        title={t("Corrigir UF dos clientes")}
        subtitle={t(
          "Ensaio a seco, aplicação em lote e reversão. A correção muda só a UF do contato; cidade, CEP e endereço ficam como estão.",
        )}
        actions={
          podeGerenciar ? (
            <Button
              type="button"
              onClick={() => void gerarEnsaio()}
              disabled={estadoEnsaio === "carregando"}
              data-testid="gerar-ensaio"
            >
              <ListChecks size={16} weight="bold" aria-hidden />
              {estadoEnsaio === "carregando" ? t("Gerando ensaio…") : t("Gerar ensaio a seco")}
            </Button>
          ) : undefined
        }
      />

      {!podeGerenciar ? (
        <NexusErrorState
          variant="denied"
          title={t("Acesso restrito a gestores")}
          description={t(
            "Esta tela corrige a UF dos contatos da empresa. Peça a um gestor para fazer a correção.",
          )}
        />
      ) : (
        <>
          {resultado ? (
            <div
              role="status"
              data-testid="resultado-aplicacao"
              className="flex items-start gap-2 rounded-lg border border-success-bg bg-success-bg/30 px-4 py-3 text-sm text-text"
            >
              <CheckCircle
                size={18}
                weight="bold"
                className="mt-0.5 shrink-0 text-success-fg"
                aria-hidden
              />
              <div className="min-w-0 space-y-1">
                <p className="font-medium">
                  {resultado.aplicados > 0
                    ? t("{n} correção(ões) aplicada(s) no lote {lote}.")
                        .replace("{n}", numero(resultado.aplicados))
                        .replace("{lote}", curtoId(resultado.lote_id))
                    : t("Nenhuma correção foi aplicada.")}
                </p>
                {resultado.pulados.length > 0 ? (
                  <p className="text-xs text-muted-foreground">
                    {t("{n} contato(s) pulado(s) na aplicação.").replace(
                      "{n}",
                      numero(resultado.pulados.length),
                    )}
                  </p>
                ) : null}
                <p className="text-xs text-muted-foreground">
                  {t("O ensaio foi consumido. Gere outro para ver a base atualizada.")}
                </p>
              </div>
            </div>
          ) : null}

          <section aria-labelledby="titulo-ensaio-uf" className="space-y-3">
            <div>
              <h2 id="titulo-ensaio-uf" className="text-base font-medium tracking-tight text-text">
                {t("Ensaio a seco")}
              </h2>
              <p className="text-sm text-muted-foreground">
                {t(
                  "O ensaio lê toda a base sem escrever nada. Ele devolve o que é corrigível, o que precisa de gente e o que está barrado.",
                )}
              </p>
            </div>

            {estadoEnsaio === "carregando" ? (
              <NexusCardsSkeleton count={2} />
            ) : estadoEnsaio === "erro" ? (
              <NexusErrorState
                title={t("Não foi possível gerar o ensaio")}
                description={
                  erroEnsaio ??
                  t(
                    "A base não pôde ser lida agora. Isto não significa que não haja nada para corrigir.",
                  )
                }
                onRetry={() => void gerarEnsaio()}
              />
            ) : estadoEnsaio === "ocioso" || !ensaio ? (
              <Card>
                <CardContent className="p-0">
                  <NexusEmptyState
                    icon={Flag}
                    headline={t("Nenhum ensaio gerado")}
                    subcopy={t(
                      "Gere o ensaio a seco para ver o plano e o código (hash) que autoriza a correção. Nada é alterado nesta etapa.",
                    )}
                    primary={{
                      label: t("Gerar ensaio a seco"),
                      onClick: () => void gerarEnsaio(),
                    }}
                  />
                </CardContent>
              </Card>
            ) : (
              <div className="space-y-4" data-testid="ensaio-resultado">
                <Card>
                  <CardHeader className="gap-2">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0">
                        <CardTitle>{t("Resultado do ensaio")}</CardTitle>
                        <p className="mt-1 text-sm text-muted-foreground">
                          {t("Gerado em {data}").replace(
                            "{data}",
                            formatarDataHora(ensaio.gerado_em, tagDoIdioma),
                          )}
                        </p>
                      </div>
                      {ensaio.resumo.corrigiveis > 0 ? (
                        <Button
                          type="button"
                          className="w-full sm:w-auto"
                          onClick={() => abrirAcao({ tipo: "aplicar" })}
                          data-testid="abrir-aplicacao"
                        >
                          {t("Aplicar {n} correções").replace(
                            "{n}",
                            numero(ensaio.resumo.corrigiveis),
                          )}
                        </Button>
                      ) : (
                        <p className="text-sm text-muted-foreground">
                          {t("Nada a aplicar neste ensaio.")}
                        </p>
                      )}
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4 pt-0">
                    <div className="rounded-xl border border-border bg-muted/40 p-3">
                      <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                        {t("Código do ensaio (hash)")}
                      </p>
                      <code
                        data-testid="ensaio-hash"
                        className="mt-1 block font-mono text-xs break-all text-text"
                      >
                        {ensaio.hash}
                      </code>
                      <p className="mt-2 text-xs text-muted-foreground">
                        {t(
                          "A aplicação exige este código de volta. Se o cadastro mudar até o clique, o servidor recusa e pede um novo ensaio.",
                        )}
                      </p>
                    </div>

                    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
                      <ResumoCartao
                        rotulo={t("Corrigíveis")}
                        valor={numero(ensaio.resumo.corrigiveis)}
                        testId="resumo-corrigiveis"
                      />
                      <ResumoCartao
                        rotulo={t("Homônimos para revisar")}
                        valor={numero(ensaio.resumo.revisar_homonimo)}
                        testId="resumo-revisar_homonimo"
                      />
                      <ResumoCartao
                        rotulo={t("Revisar sem prova")}
                        valor={numero(ensaio.resumo.revisar_sem_prova)}
                        testId="resumo-revisar_sem_prova"
                      />
                      <ResumoCartao
                        rotulo={t("Barrados por NF-e")}
                        valor={numero(ensaio.resumo.barrados_nota)}
                        testId="resumo-barrados_nota"
                      />
                      <ResumoCartao
                        rotulo={t("Fora (LGPD)")}
                        valor={numero(ensaio.resumo.fora)}
                        testId="resumo-fora"
                      />
                      <ResumoCartao
                        rotulo={t("Confirmados por humano")}
                        valor={numero(ensaio.resumo.confirmados ?? 0)}
                        testId="resumo-confirmados"
                      />
                    </dl>

                    <p className="text-xs text-muted-foreground">
                      {t(
                        "{total} contatos analisados · {corretos} já corretos · {semCidade} sem cidade",
                      )
                        .replace("{total}", numero(ensaio.resumo.total))
                        .replace("{corretos}", numero(ensaio.resumo.ja_corretos))
                        .replace("{semCidade}", numero(ensaio.resumo.sem_cidade))}
                    </p>
                  </CardContent>
                </Card>

                {gruposDoEnsaio.length === 0 ? (
                  <Card>
                    <CardContent className="p-4 text-sm text-muted-foreground">
                      {t("Nenhum contato pendente neste ensaio.")}
                    </CardContent>
                  </Card>
                ) : (
                  <div className="space-y-4">
                    {gruposDoEnsaio.map(({ categoria, itens }) => {
                      const info = INFO_CATEGORIA[categoria];
                      return (
                        <Card key={categoria} data-testid={`grupo-${categoria}`}>
                          <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 border-b border-border pb-3">
                            <h3 className="text-sm font-medium text-text">{t(info.secao)}</h3>
                            <Badge variant={info.variante}>{numero(itens.length)}</Badge>
                          </CardHeader>
                          <CardContent className="p-0">
                            <ul className="divide-y divide-border">
                              {itens.map((item) => {
                                const ufAtual = item.ufAtual?.trim().toUpperCase() ?? null;
                                const podeConfirmar =
                                  categoria === "revisar_homonimo" &&
                                  ufAtual !== null &&
                                  ufAtual.length === 2;
                                const regra = regraLegivel(item.regra);
                                return (
                                  <li
                                    key={item.contactId}
                                    className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between"
                                    data-testid={`item-${categoria}`}
                                  >
                                    <div className="min-w-0 space-y-1.5">
                                      <div className="flex flex-wrap items-center gap-2">
                                        <p className="text-sm font-medium text-text">
                                          {textoLocalDoItem(item, t)}
                                        </p>
                                        {categoria === "corrigivel" && item.ufCorreta ? (
                                          <Badge
                                            variant="outline"
                                            aria-label={t("UF {antes} para {depois}")
                                              .replace("{antes}", ufOuVazia(item.ufAtual))
                                              .replace("{depois}", item.ufCorreta)}
                                          >
                                            {t("UF")}: {ufOuVazia(item.ufAtual)} → {item.ufCorreta}
                                          </Badge>
                                        ) : null}
                                      </div>
                                      <p className="text-sm text-pretty text-muted-foreground">
                                        {item.motivo}
                                      </p>
                                      {regra ? (
                                        <p className="text-xs text-muted-foreground">
                                          {t("Regra: {regra}").replace("{regra}", t(regra))}
                                        </p>
                                      ) : null}
                                      <p className="font-mono text-[12px] break-all text-muted-foreground">
                                        {item.contactId}
                                      </p>
                                    </div>
                                    {podeConfirmar ? (
                                      <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        className="w-full sm:w-auto"
                                        onClick={() => abrirAcao({ tipo: "homonimo", item })}
                                        data-testid={`confirmar-homonimo-${item.contactId}`}
                                      >
                                        {t("Confirmar UF atual ({uf})").replace(
                                          "{uf}",
                                          ufAtual ?? "",
                                        )}
                                      </Button>
                                    ) : categoria === "revisar_homonimo" ? (
                                      <p className="text-xs text-muted-foreground sm:max-w-56">
                                        {t("Sem UF atual: o homônimo fica para revisão manual.")}
                                      </p>
                                    ) : null}
                                  </li>
                                );
                              })}
                            </ul>
                          </CardContent>
                        </Card>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </section>

          <section aria-labelledby="titulo-historico-uf" className="space-y-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <h2
                  id="titulo-historico-uf"
                  className="text-base font-medium tracking-tight text-text"
                >
                  {t("Histórico de correções")}
                </h2>
                <p className="text-sm text-muted-foreground">
                  {t(
                    "Lotes aplicados, decisões por contato e confirmações humanas. Tudo pode ser desfeito enquanto o cadastro ainda estiver como foi deixado.",
                  )}
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void carregarHistorico()}
                disabled={estadoHistorico === "carregando"}
                data-testid="atualizar-historico"
              >
                <ArrowsClockwise size={14} weight="bold" aria-hidden />
                {t("Atualizar")}
              </Button>
            </div>

            {estadoHistorico === "carregando" ? (
              <NexusCardsSkeleton count={2} />
            ) : estadoHistorico === "erro" ? (
              <NexusErrorState
                title={t("Não foi possível carregar o histórico")}
                description={t(
                  "O histórico não pôde ser lido agora. Isto não significa que não haja correções registradas.",
                )}
                onRetry={() => void carregarHistorico()}
              />
            ) : !temHistorico ? (
              <Card>
                <CardContent className="p-4 text-sm text-muted-foreground">
                  {t("Nenhuma correção ou confirmação registrada ainda.")}
                </CardContent>
              </Card>
            ) : (
              <div className="space-y-4">
                {historico.lotes.length > 0 ? (
                  <Card>
                    <CardHeader className="border-b border-border pb-3">
                      <h3 className="text-sm font-medium text-text">{t("Lotes aplicados")}</h3>
                    </CardHeader>
                    <CardContent className="p-0">
                      <ul className="divide-y divide-border">
                        {historico.lotes.map((lote) => {
                          const revertido = Boolean(lote.revertido_em);
                          return (
                            <li
                              key={lote.id}
                              data-testid="lote-correcao"
                              className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between"
                            >
                              <div className="min-w-0 space-y-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <p className="text-sm font-medium text-text">
                                    {t("Lote")}{" "}
                                    <span className="font-mono text-xs">{curtoId(lote.id)}</span>
                                  </p>
                                  <Badge variant={revertido ? "neutral" : "success"}>
                                    {revertido ? t("Revertido") : t("Aplicado")}
                                  </Badge>
                                </div>
                                <p className="text-sm text-muted-foreground">
                                  {formatarDataHora(lote.aplicado_em, tagDoIdioma)} ·{" "}
                                  {t("{n} aplicados").replace("{n}", numero(lote.aplicados))} ·{" "}
                                  {t("{n} pulados").replace("{n}", numero(lote.pulados))}
                                </p>
                                {revertido ? (
                                  <p className="text-xs text-muted-foreground">
                                    {t("Revertido em {data}").replace(
                                      "{data}",
                                      formatarDataHora(lote.revertido_em, tagDoIdioma),
                                    )}
                                  </p>
                                ) : null}
                                <p className="text-xs break-all text-muted-foreground">
                                  {t("Plano")}: <span className="font-mono">{lote.plano_hash}</span>
                                </p>
                              </div>
                              {!revertido && lote.aplicados > 0 ? (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  className="w-full sm:w-auto"
                                  onClick={() => abrirAcao({ tipo: "lote", lote })}
                                  data-testid={`reverter-lote-${lote.id}`}
                                >
                                  {t("Reverter lote")}
                                </Button>
                              ) : null}
                            </li>
                          );
                        })}
                      </ul>
                    </CardContent>
                  </Card>
                ) : null}

                {historico.decisoes.length > 0 ? (
                  <Card>
                    <CardHeader className="border-b border-border pb-3">
                      <h3 className="text-sm font-medium text-text">{t("Decisões por contato")}</h3>
                    </CardHeader>
                    <CardContent className="p-0">
                      <ul className="divide-y divide-border">
                        {historico.decisoes.map((decisao) => {
                          const ehConfirmacao = decisao.tipo === "confirmacao";
                          const revertida =
                            decisao.estado === "revertida" || Boolean(decisao.revertida_em);
                          const revogada =
                            decisao.estado === "revogada" || Boolean(decisao.revogada_em);
                          const encerrada = ehConfirmacao ? revogada : revertida;
                          const regra = regraLegivel(decisao.regra);
                          return (
                            <li
                              key={decisao.id}
                              data-testid={
                                ehConfirmacao ? "decisao-confirmacao" : "decisao-correcao"
                              }
                              className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between"
                            >
                              <div className="min-w-0 space-y-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <p className="text-sm font-medium text-text">
                                    {ehConfirmacao
                                      ? `${t("UF confirmada")} · ${decisao.uf_confirmada ?? "—"}`
                                      : `${t("Correção de UF")} · ${ufOuVazia(decisao.de)} → ${
                                          decisao.para ?? "—"
                                        }`}
                                  </p>
                                  <Badge
                                    variant={
                                      encerrada ? "neutral" : ehConfirmacao ? "default" : "success"
                                    }
                                  >
                                    {ehConfirmacao
                                      ? revogada
                                        ? t("Revogada")
                                        : t("Confirmada")
                                      : revertida
                                        ? t("Revertida")
                                        : t("Aplicada")}
                                  </Badge>
                                </div>
                                <p className="text-sm text-muted-foreground">
                                  {formatarDataHora(decisao.em, tagDoIdioma)}
                                  {regra
                                    ? ` · ${t("Regra: {regra}").replace("{regra}", t(regra))}`
                                    : ""}
                                </p>
                                {decisao.motivo ? (
                                  <p className="text-sm text-pretty text-muted-foreground">
                                    {decisao.motivo}
                                  </p>
                                ) : null}
                                {ehConfirmacao && revogada ? (
                                  <p className="text-xs text-muted-foreground">
                                    {t("Revogada em {data}").replace(
                                      "{data}",
                                      formatarDataHora(decisao.revogada_em, tagDoIdioma),
                                    )}
                                  </p>
                                ) : null}
                                {!ehConfirmacao && revertida ? (
                                  <p className="text-xs text-muted-foreground">
                                    {t("Revertida em {data}").replace(
                                      "{data}",
                                      formatarDataHora(decisao.revertida_em, tagDoIdioma),
                                    )}
                                  </p>
                                ) : null}
                                <p className="text-xs break-all text-muted-foreground">
                                  {t("Contato")}:{" "}
                                  <span className="font-mono">{decisao.contact_id}</span>
                                </p>
                              </div>
                              {ehConfirmacao ? (
                                !revogada ? (
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    className="w-full sm:w-auto"
                                    onClick={() => abrirAcao({ tipo: "confirmacao", decisao })}
                                    data-testid={`revogar-confirmacao-${decisao.id}`}
                                  >
                                    {t("Revogar confirmação")}
                                  </Button>
                                ) : null
                              ) : !revertida ? (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  className="w-full sm:w-auto"
                                  onClick={() => abrirAcao({ tipo: "decisao", decisao })}
                                  data-testid={`reverter-decisao-${decisao.id}`}
                                >
                                  {t("Reverter")}
                                </Button>
                              ) : null}
                            </li>
                          );
                        })}
                      </ul>
                    </CardContent>
                  </Card>
                ) : null}
              </div>
            )}
          </section>

          <section aria-labelledby="titulo-legado-uf" className="space-y-3">
            <div>
              <h2 id="titulo-legado-uf" className="text-base font-medium tracking-tight text-text">
                {t("Correções antigas do cron")}
              </h2>
              <p className="text-sm text-muted-foreground">
                {t(
                  "Correções automáticas feitas antes desta tela. Elas podem ser desfeitas enquanto o contato ainda estiver com a UF que a correção deixou e não houver NF-e viva ou emitida.",
                )}
              </p>
            </div>

            {estadoLegado === "carregando" ? (
              <NexusCardsSkeleton count={2} />
            ) : estadoLegado === "erro" ? (
              <NexusErrorState
                title={t("Não foi possível carregar as correções antigas")}
                description={t(
                  "As correções antigas não puderam ser lidas agora. Isto não significa que não existam.",
                )}
                onRetry={() => void carregarLegado()}
              />
            ) : legado.length === 0 ? (
              <Card>
                <CardContent className="p-4 text-sm text-muted-foreground">
                  {t("Nenhuma correção antiga encontrada.")}
                </CardContent>
              </Card>
            ) : (
              <Card>
                <CardContent className="p-0">
                  <ul className="divide-y divide-border">
                    {legado.map((correcao) => {
                      const status = statusDoLegado(correcao.estado);
                      return (
                        <li
                          key={correcao.id}
                          data-testid="legado-item"
                          className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between"
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="text-sm font-medium text-text">
                                {correcao.contact_cidade?.trim() || t("Cidade não informada")}
                              </p>
                              <Badge variant={status.variante}>{t(status.texto)}</Badge>
                            </div>
                            <p className="text-sm text-muted-foreground">
                              {t("UF {antes} → {depois}")
                                .replace("{antes}", ufOuVazia(correcao.antes))
                                .replace("{depois}", ufOuVazia(correcao.depois))}
                              {" · "}
                              {t("UF atual: {uf}").replace("{uf}", ufOuVazia(correcao.uf_atual))}
                            </p>
                            <p className="text-xs text-muted-foreground">
                              {formatarDataHora(correcao.criado_em, tagDoIdioma)}
                            </p>
                            <p className="text-xs break-all text-muted-foreground">
                              {t("Contato")}:{" "}
                              <span className="font-mono">{correcao.contact_id ?? "—"}</span>
                            </p>
                          </div>
                          {correcao.pode_reverter ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="w-full sm:w-auto"
                              onClick={() => abrirAcao({ tipo: "legado", correcao })}
                              data-testid={`reverter-legado-${correcao.id}`}
                            >
                              {t("Reverter correção antiga")}
                            </Button>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                </CardContent>
              </Card>
            )}
          </section>

          <Dialog
            open={acao !== null}
            onOpenChange={(aberto) => {
              if (!aberto) fecharAcao();
            }}
          >
            <DialogContent>
              {acao ? (
                <>
                  <DialogHeader>
                    <DialogTitle>{tituloDaAcao(acao)}</DialogTitle>
                    <DialogDescription>{descricaoDaAcao(acao)}</DialogDescription>
                  </DialogHeader>

                  {acao.tipo === "aplicar" && ensaio ? (
                    <div className="space-y-3 rounded-xl border border-border bg-muted/40 p-4">
                      <div>
                        <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                          {t("Código do ensaio (hash)")}
                        </p>
                        <code
                          data-testid="hash-confirmacao"
                          className="mt-1 block font-mono text-xs break-all text-text"
                        >
                          {ensaio.hash}
                        </code>
                      </div>
                      <label
                        htmlFor="confirmo-aplicacao-uf"
                        className="flex cursor-pointer items-start gap-2 text-sm text-text"
                      >
                        <input
                          id="confirmo-aplicacao-uf"
                          type="checkbox"
                          checked={aplicacaoConfirmada}
                          onChange={(evento) => setAplicacaoConfirmada(evento.target.checked)}
                          disabled={enviando}
                          className="mt-0.5 h-4 w-4 shrink-0"
                        />
                        <span>
                          {t("Revisei o ensaio e confirmo aplicar {n} correções de UF.").replace(
                            "{n}",
                            numero(ensaio.resumo.corrigiveis),
                          )}
                        </span>
                      </label>
                    </div>
                  ) : null}

                  {acao.tipo === "homonimo" ? (
                    <div className="space-y-2">
                      <Label htmlFor="motivo-confirmacao-uf">{t("Motivo (opcional)")}</Label>
                      <Textarea
                        id="motivo-confirmacao-uf"
                        value={motivoConfirmacao}
                        onChange={(evento) => setMotivoConfirmacao(evento.target.value)}
                        placeholder={t("Ex.: cliente confirmou que é de Irati/SC.")}
                        maxLength={500}
                        rows={3}
                        disabled={enviando}
                      />
                    </div>
                  ) : null}

                  {erroAcao ? (
                    <p
                      role="alert"
                      className="rounded-lg border border-error/40 bg-error-bg px-3 py-2 text-sm text-error-fg"
                    >
                      {erroAcao}
                    </p>
                  ) : null}

                  <DialogFooter className="gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      className="min-h-11"
                      disabled={enviando}
                      onClick={fecharAcao}
                    >
                      {t("Cancelar")}
                    </Button>
                    {erroCodigo === "plano_desatualizado" ? (
                      <Button
                        type="button"
                        variant="outline"
                        className="min-h-11"
                        disabled={enviando}
                        onClick={() => {
                          fecharAcao();
                          void gerarEnsaio();
                        }}
                      >
                        {t("Gerar novo ensaio")}
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      className="min-h-11"
                      disabled={enviando || (acao.tipo === "aplicar" && !aplicacaoConfirmada)}
                      onClick={() => void confirmarAcao()}
                      data-testid="confirmar-acao"
                    >
                      {enviando ? rotuloEnviando(acao) : rotuloConfirmar(acao)}
                    </Button>
                  </DialogFooter>
                </>
              ) : null}
            </DialogContent>
          </Dialog>
        </>
      )}

      {podeGerenciar ? (
        <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <Warning size={14} className="mt-0.5 shrink-0" aria-hidden />
          {t(
            "Contatos com NF-e viva ou emitida nunca são alterados automaticamente, mesmo depois de aplicados. Em caso de dúvida, gere um novo ensaio antes de agir.",
          )}
        </p>
      ) : null}
    </div>
  );
}
