"use client";
/**
 * O formulário da tela de distribuição de atendimento (issue #144).
 *
 * A cópia é a parte que importa aqui, não o layout: quem instala este produto
 * numa VPS não sabe o que é "round robin" nem "visibility mode". Cada opção diz
 * o que ACONTECE com o cliente e com o atendente, e cada modo tem a sua
 * consequência escrita — inclusive a ruim.
 */
import { useEffect, useState, useTransition } from "react";
import { nexusToast as toast } from "@/components/nexus-ui/feedback/nexus-toast";

import { RodapeDeSalvamento } from "@/components/nexus-ui/forms/rodape-de-salvamento";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/nexus-ui/forms/form-field";
import { apiClient } from "@/lib/api/client";
import type { VisibilityMode } from "@/lib/auth/types";
import { ROUTING_MODES, VISIBILITY_MODES, type RoutingMode } from "@/lib/schemas/routing";
import { useT } from "@/hooks/i18n/useT";

export interface AtendimentoConfig {
  mode: RoutingMode;
  max_retries: number;
  backoff_seconds: number;
  visibility_mode: VisibilityMode;
}

/** Uma sessão de WhatsApp da organização, como `GET /channel-sessions` devolve. */
interface SessaoDeCanal {
  id: string;
  display_name: string;
  phone_number: string | null;
  status: string;
}

const STATUS_DO_CANAL: Record<string, string> = {
  WORKING: "conectado",
  SCAN_QR_CODE: "aguardando leitura do QR",
  STARTING: "iniciando",
  STOPPED: "desconectado",
  FAILED: "falhou",
};

const MODO_COPY: Record<RoutingMode, { titulo: string; corpo: string }> = {
  manual: {
    titulo: "Cada um pega o que quiser",
    corpo:
      "Todo cliente novo cai numa fila aberta e o primeiro atendente que clicar assume. " +
      "Simples, e é onde nasce a discussão de quem furou a fila.",
  },
  round_robin: {
    titulo: "Rodízio automático entre os atendentes",
    corpo:
      "Cliente 1 vai para o atendente A, cliente 2 para o B, e ao acabar a lista volta ao " +
      "primeiro. Quem recebe é sempre quem está há mais tempo sem receber — entre os que " +
      "estão disponíveis e dentro do horário. Ninguém escolhe, então não há fila furada.",
  },
};

const VISIBILIDADE_COPY: Record<VisibilityMode, { titulo: string; corpo: string }> = {
  all: {
    titulo: "Todos veem tudo",
    corpo: "Qualquer atendente abre a conversa e o negócio de qualquer colega.",
  },
  own_and_unassigned: {
    titulo: "Os seus, mais os que ainda não têm dono",
    corpo:
      "O atendente vê a própria carteira e a fila de quem chegou agora. Não vê o que já é " +
      "de um colega.",
  },
  own: {
    titulo: "Só os seus",
    corpo:
      "O atendente vê apenas o que foi direcionado a ele — nem a fila. Combine com o " +
      "rodízio: sem alguém distribuindo, ninguém recebe nada e as telas ficam vazias.",
  },
};

function Escolha({
  nome,
  valor,
  atual,
  titulo,
  corpo,
  onPick,
  disabled,
}: {
  nome: string;
  valor: string;
  atual: string;
  titulo: string;
  corpo: string;
  onPick: (v: string) => void;
  disabled: boolean;
}) {
  const marcado = atual === valor;
  return (
    <label
      data-testid={`opcao-${nome}-${valor}`}
      data-marcada={marcado ? "sim" : "nao"}
      className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors ${
        marcado ? "border-primary bg-primary/5" : "border-border hover:bg-muted/40"
      }`}
    >
      <input
        type="radio"
        name={nome}
        value={valor}
        checked={marcado}
        onChange={() => onPick(valor)}
        disabled={disabled}
        className="mt-1 h-4 w-4 shrink-0 accent-primary"
        aria-label={titulo}
      />
      <span className="space-y-1">
        <span className="block text-sm font-medium">{titulo}</span>
        <span className="block text-xs text-muted-foreground">{corpo}</span>
      </span>
    </label>
  );
}

export function AtendimentoForm({
  initial,
  orcamentoPdf,
}: {
  initial: AtendimentoConfig;
  orcamentoPdf: { channel_session_id: string | null };
}) {
  const t = useT();
  const [form, setForm] = useState<AtendimentoConfig>(initial);
  const [salvo, setSalvo] = useState<AtendimentoConfig>(initial);
  const [isPending, startTransition] = useTransition();

  // O número que envia o PDF do pedido. A lista vem da Central de Conexões;
  // a escolha é salva em `settings.orcamento_pdf` pela rota dedicada.
  const sessaoConfigurada = orcamentoPdf.channel_session_id ?? "";
  const [sessao, setSessao] = useState(sessaoConfigurada);
  const [sessaoSalva, setSessaoSalva] = useState(sessaoConfigurada);
  const [sessoes, setSessoes] = useState<SessaoDeCanal[] | null>(null);
  const [salvandoSessao, setSalvandoSessao] = useState(false);

  useEffect(() => {
    let vivo = true;
    apiClient
      .get<{ data: SessaoDeCanal[] }>("/api/v1/channel-sessions")
      .then((corpo) => {
        if (!vivo) return;
        const lista = corpo.data ?? [];
        setSessoes(lista);
        // O GET da config já ignora sessão inválida; aqui a lista é a fonte e
        // o select não pode ficar preso a um id que não existe mais.
        if (sessaoConfigurada && !lista.some((s) => s.id === sessaoConfigurada)) {
          setSessao("");
          setSessaoSalva("");
        }
      })
      .catch(() => {
        if (vivo) setSessoes([]);
      });
    return () => {
      vivo = false;
    };
  }, [sessaoConfigurada]);

  async function salvarSessao() {
    setSalvandoSessao(true);
    try {
      await apiClient.patch("/api/v1/settings/orcamento-pdf", {
        channel_session_id: sessao || null,
      });
      setSessaoSalva(sessao);
      toast.success(t("Número do PDF salvo."));
    } catch (err) {
      toast.error(err instanceof Error ? t(err.message) : t("Não consegui salvar."));
    } finally {
      setSalvandoSessao(false);
    }
  }

  const sujo = JSON.stringify(form) !== JSON.stringify(salvo);

  /**
   * O aviso que evita o pior par de escolhas. Não é decoração: "só os seus" com
   * distribuição manual significa que ninguém enxerga a fila para pegar, então
   * nada é atendido — e a tela de todo mundo fica vazia sem explicação.
   */
  const combinacaoMorta = form.visibility_mode === "own" && form.mode === "manual";

  function salvar(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      try {
        await apiClient.patch("/api/v1/settings/routing", form);
        setSalvo(form);
        toast.success(t("Distribuição de atendimento salva."));
      } catch (err) {
        toast.error(err instanceof Error ? t(err.message) : t("Não consegui salvar."));
      }
    });
  }

  return (
    <form onSubmit={salvar} className="flex max-w-3xl flex-col gap-6" data-testid="form-atendimento">
      <Card className="hover-raise space-y-4 p-4">
        <div>
          <h2 className="text-sm font-semibold">{t("Quem recebe o cliente novo")}</h2>
          <p className="text-xs text-muted-foreground">
            {t("Vale para conversa que chega sem dono.")}
          </p>
        </div>
        <div className="space-y-2">
          {ROUTING_MODES.map((m) => (
            <Escolha
              key={m}
              nome="modo"
              valor={m}
              atual={form.mode}
              titulo={t(MODO_COPY[m].titulo)}
              corpo={t(MODO_COPY[m].corpo)}
              disabled={isPending}
              onPick={(v) => setForm((f) => ({ ...f, mode: v as RoutingMode }))}
            />
          ))}
        </div>

        {form.mode === "round_robin" ? (
          <div className="grid gap-4 border-t pt-4 sm:grid-cols-2">
            <FormField
              label={t("Tentativas antes de desistir")}
              id="max_retries"
              hint={t(
                "Quando não há ninguém disponível, o sistema tenta de novo mais tarde. Ao estourar, a conversa fica na fila esperando alguém.",
              )}
            >
              <Input
                type="number"
                min={0}
                max={20}
                value={form.max_retries}
                disabled={isPending}
                onChange={(e) =>
                  setForm((f) => ({ ...f, max_retries: Number(e.target.value) }))
                }
              />
            </FormField>
            <FormField label={t("Espera entre tentativas (segundos)")} id="backoff_seconds">
              <Input
                type="number"
                min={1}
                max={3600}
                value={form.backoff_seconds}
                disabled={isPending}
                onChange={(e) =>
                  setForm((f) => ({ ...f, backoff_seconds: Number(e.target.value) }))
                }
              />
            </FormField>
          </div>
        ) : null}
      </Card>

      <Card className="hover-raise space-y-4 p-4">
        <div>
          <h2 className="text-sm font-semibold">{t("O que cada atendente enxerga")}</h2>
          <p className="text-xs text-muted-foreground">
            {t("Restringe apenas quem tem o papel")} <strong>{t("Atendente")}</strong>.{" "}
            {t("Gerente e administrador continuam vendo a operação inteira.")}
          </p>
        </div>
        <div className="space-y-2">
          {VISIBILITY_MODES.map((v) => (
            <Escolha
              key={v}
              nome="visibilidade"
              valor={v}
              atual={form.visibility_mode}
              titulo={t(VISIBILIDADE_COPY[v].titulo)}
              corpo={t(VISIBILIDADE_COPY[v].corpo)}
              disabled={isPending}
              onPick={(x) => setForm((f) => ({ ...f, visibility_mode: x as VisibilityMode }))}
            />
          ))}
        </div>

        {combinacaoMorta ? (
          <p
            data-testid="aviso-combinacao-morta"
            className="rounded-lg border border-warning/40 bg-warning-bg p-3 text-xs text-warning-fg"
          >
            {t("Com")} <strong>&ldquo;{t("só os seus")}&rdquo;</strong>{" "}
            {t(
              "e distribuição manual, ninguém enxerga a fila para pegar — e nenhum cliente é atendido. Ligue o rodízio para que alguém receba.",
            )}
          </p>
        ) : null}
      </Card>

      <Card className="hover-raise space-y-4 p-4" data-testid="orcamento-pdf-config">
        <div>
          <h2 className="text-sm font-semibold">{t("PDF do pedido pelo WhatsApp")}</h2>
          <p className="text-xs text-muted-foreground">
            {t(
              "Um clique envia o PDF do pedido como documento pelo número escolhido, e a conversa aparece no inbox. Sem número configurado, o envio cai no compartilhamento manual.",
            )}
          </p>
        </div>
        <FormField
          label={t("Número que envia o PDF")}
          id="orcamento-pdf-sessao"
          hint={t("Aparecem o número e o estado da conexão. Só números conectados enviam.")}
        >
          <select
            id="orcamento-pdf-sessao"
            className="h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm text-text disabled:opacity-60"
            value={sessao}
            onChange={(e) => setSessao(e.target.value)}
            disabled={salvandoSessao || sessoes === null}
          >
            <option value="">{t("Compartilhamento manual (sem número)")}</option>
            {(sessoes ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {`${s.phone_number ?? s.display_name} · ${t(STATUS_DO_CANAL[s.status] ?? s.status)}`}
              </option>
            ))}
          </select>
        </FormField>
        {sessoes !== null && sessoes.length === 0 && (
          <p className="text-xs text-warning-fg" data-testid="orcamento-pdf-sem-canal">
            {t("Nenhum número conectado. Conecte um em Conexões para enviar o PDF em um clique.")}
          </p>
        )}
        <Button
          type="button"
          size="sm"
          onClick={() => void salvarSessao()}
          disabled={salvandoSessao || sessao === sessaoSalva}
          data-testid="salvar-orcamento-pdf"
        >
          {salvandoSessao ? t("Salvando…") : t("Salvar número")}
        </Button>
      </Card>

      <RodapeDeSalvamento sujo={sujo} salvando={isPending} />
    </form>
  );
}
