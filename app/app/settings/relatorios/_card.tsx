"use client";

import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { FormField } from "@/components/nexus-ui/forms/form-field";
import { NexusErrorState } from "@/components/nexus-ui/feedback/NexusErrorState";
import { NexusLoading } from "@/components/nexus-ui/feedback/NexusLoading";
import { nexusToast as toast } from "@/components/nexus-ui/feedback/nexus-toast";
import { useT } from "@/hooks/i18n/useT";
import {
  telefoneDoRelatorioValido,
  useRelatorioDiario,
  useSalvarRelatorioDiario,
} from "@/hooks/settings/useRelatorioDiario";
import { ApiError } from "@/lib/api/types";

/**
 * CARD DO RELATÓRIO DIÁRIO — a superfície que faltava.
 *
 * O motor entrou na 4.3.0 lendo `organizations.settings.relatorio_diario`, mas
 * não havia onde ligar: sem a chave, o cron não envia nada. Esta tela é a
 * única porta para a configuração.
 *
 * O telefone volta MASCARADO do GET, e é assim que ele aparece. Quando a
 * pessoa edita, o campo nasce vazio: o número inteiro não é reexibido, e
 * deixá-lo em branco mantém o que já está salvo. É o único jeito de trocar o
 * nome sem obrigar a redigitar o telefone, sem devolver PII para a tela.
 *
 * A hora é 18:00 no fuso da organização e não se edita aqui: o cron do motor
 * usa exatamente essa régua.
 */
export function RelatorioDiarioCard({ fuso }: { fuso: string | null }) {
  const t = useT();
  const { data, isLoading, isError, refetch } = useRelatorioDiario();
  const salvar = useSalvarRelatorioDiario();

  const [editando, setEditando] = useState(false);
  const [nome, setNome] = useState("");
  const [telefone, setTelefone] = useState("");
  const [erros, setErros] = useState<{ nome?: string; telefone?: string; geral?: string }>({});

  const cadastrado = Boolean(data?.telefone && data.nome);
  const horario = fuso ? `${t("Todo dia às 18:00")} (${fuso})` : t("Todo dia às 18:00, no fuso da organização");

  function abrirEdicao() {
    setNome(data?.nome ?? "");
    setTelefone("");
    setErros({});
    setEditando(true);
  }

  async function alternarLigado(ligar: boolean) {
    if (!data) return;
    // Sem telefone configurado, ligar passa pelo formulário: não há para quem
    // enviar. O PATCH é parcial, mas o servidor recusa ligar sem número (409).
    if (ligar && !cadastrado) {
      abrirEdicao();
      setErros({ telefone: mensagemDeTelefoneObrigatorio(t) });
      return;
    }
    setErros({});
    try {
      await salvar.mutateAsync({ ativo: ligar });
      toast.success(ligar ? t("Relatório diário ligado.") : t("Relatório diário desligado."));
    } catch (erro) {
      // O telefone salvo pode ter sumido por outra sessão: o 409 é a resposta
      // do servidor para "ligar sem número". Leva ao formulário, não a um toast
      // genérico.
      if (ligar && ehTelefoneObrigatorio(erro)) {
        abrirEdicao();
        setErros({ telefone: mensagemDeTelefoneObrigatorio(t) });
        return;
      }
      toast.error(mensagemDoErro(erro, t));
    }
  }

  async function enviar(evento: React.FormEvent) {
    evento.preventDefault();
    const nomeLimpo = nome.trim();
    const telefoneLimpo = telefone.trim();
    const proximosErros: typeof erros = {};

    if (nomeLimpo.length === 0) {
      proximosErros.nome = t("Diga o nome de quem recebe.");
    } else if (nomeLimpo.length > 80) {
      proximosErros.nome = t("Use no máximo 80 caracteres.");
    }

    if (!telefoneLimpo && !data?.telefone) {
      proximosErros.telefone = t("Informe o telefone com o código do país, por exemplo +55 11 99999-9999.");
    } else if (telefoneLimpo && !telefoneDoRelatorioValido(telefoneLimpo)) {
      proximosErros.telefone = t(
        "Telefone inválido. Use DDD e número, por exemplo (47) 99675-1010 ou +5547996751010.",
      );
    }

    if (Object.keys(proximosErros).length > 0) {
      setErros(proximosErros);
      return;
    }

    setErros({});
    try {
      await salvar.mutateAsync({
        ativo: true,
        nome: nomeLimpo,
        ...(telefoneLimpo ? { telefone: telefoneLimpo } : {}),
      });
      setEditando(false);
      setTelefone("");
      toast.success(t("Relatório diário salvo."));
    } catch (erro) {
      // O 409 de "ligar sem telefone" vira erro no campo, não na faixa geral:
      // a ação que a pessoa precisa tomar mora no input do telefone.
      if (ehTelefoneObrigatorio(erro)) {
        setErros({ telefone: mensagemDeTelefoneObrigatorio(t) });
        return;
      }
      const doCampo = errosDaApi(erro);
      setErros({
        nome: doCampo.nome ?? undefined,
        telefone: doCampo.telefone ?? undefined,
        geral: doCampo.geral ?? mensagemDoErro(erro, t),
      });
    }
  }

  if (isLoading) {
    return (
      <Card className="hover-raise p-6" data-testid="cartao-relatorio-diario">
        <NexusLoading label={t("Carregando o relatório diário…")} />
      </Card>
    );
  }

  if (isError || !data) {
    return (
      <Card className="hover-raise p-6" data-testid="cartao-relatorio-diario">
        <NexusErrorState
          title={t("Não foi possível ler o relatório diário")}
          description={t("Nada foi alterado. Tente carregar de novo.")}
          onRetry={() => void refetch()}
        />
      </Card>
    );
  }

  return (
    <Card className="hover-raise space-y-4 p-6" data-testid="cartao-relatorio-diario">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold">{t("Relatório diário no WhatsApp")}</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {t(
              "Um resumo do dia com vendas, notas, atividade e campanhas. Sai todos os dias às 18:00, no fuso da organização.",
            )}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Badge variant={data.ativo ? "success" : "neutral"}>
            {data.ativo ? t("Ligado") : t("Desligado")}
          </Badge>
          <Switch
            checked={data.ativo}
            disabled={salvar.isPending || editando}
            onCheckedChange={(ligar) => void alternarLigado(ligar)}
            aria-label={t("Ligar relatório diário")}
            data-testid="interruptor-relatorio-diario"
          />
        </div>
      </div>

      {editando ? (
        <form onSubmit={enviar} noValidate className="space-y-4" data-testid="form-relatorio-diario">
          <FormField
            id="relatorio-nome"
            label={t("Quem recebe")}
            obrigatorio
            hint={t("O nome que aparece no contato e na mensagem.")}
            erro={erros.nome}
          >
            <Input
              value={nome}
              onChange={(e) => setNome(e.target.value)}
              maxLength={80}
              autoComplete="name"
              placeholder={t("Boss")}
            />
          </FormField>

          <FormField
            id="relatorio-telefone"
            label={t("Telefone do WhatsApp")}
            obrigatorio={!data.telefone}
            hint={
              data.telefone
                ? t("Já configurado: {telefone}. Deixe em branco para manter ou digite o número completo para trocar.").replace(
                    "{telefone}",
                    data.telefone,
                  )
                : t("Com DDD, por exemplo (47) 99675-1010. O código do país é opcional.")
            }
            erro={erros.telefone}
          >
            <Input
              value={telefone}
              onChange={(e) => setTelefone(e.target.value)}
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder="Ex.: (47) 99675-1010"
            />
          </FormField>

          {erros.geral ? (
            <p role="alert" className="text-sm text-destructive">
              {erros.geral}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" disabled={salvar.isPending}>
              {salvar.isPending ? t("Salvando…") : t("Salvar")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={salvar.isPending}
              onClick={() => {
                setEditando(false);
                setErros({});
                setTelefone("");
              }}
            >
              {t("Cancelar")}
            </Button>
            <span className="text-xs text-muted-foreground">{horario}</span>
          </div>
        </form>
      ) : (
        <div className="space-y-3">
          {cadastrado ? (
            <div className="rounded-lg border border-border bg-surface-elevated p-3">
              <p className="text-sm">
                {t("Quem recebe")}: <span className="font-medium">{data.nome}</span>
              </p>
              <p className="mt-0.5 font-mono text-sm text-muted-foreground">{data.telefone}</p>
              <p className="mt-1 text-xs text-muted-foreground">{horario}</p>
              {!data.ativo ? (
                <p className="mt-2 text-xs text-warning-fg">
                  {t("Desligado: nada é enviado enquanto o interruptor estiver desligado.")}
                </p>
              ) : null}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              {t(
                "Nenhum número configurado. Ligue o relatório e informe quem recebe: é para lá que o resumo das 18:00 vai.",
              )}
            </p>
          )}

          <Button size="sm" variant="outline" onClick={abrirEdicao} disabled={salvar.isPending}>
            {cadastrado ? t("Editar quem recebe") : t("Configurar quem recebe")}
          </Button>
        </div>
      )}
    </Card>
  );
}

/** Ligar sem número salvo é recusa do servidor (409), não erro de formulário. */
function ehTelefoneObrigatorio(erro: unknown): boolean {
  return (
    erro instanceof ApiError &&
    (erro.status === 409 || erro.code === "relatorio_diario_sem_telefone")
  );
}

function mensagemDeTelefoneObrigatorio(t: (texto: string) => string): string {
  return t("Informe o telefone de quem recebe para ligar o relatório.");
}

function mensagemDoErro(erro: unknown, t: (texto: string) => string): string {
  if (erro instanceof ApiError) {
    if (ehTelefoneObrigatorio(erro)) return mensagemDeTelefoneObrigatorio(t);
    if (erro.code === "forbidden_role") return t("Só quem administra a empresa pode mudar isso.");
    if (erro.code === "validation_error") return t("Confira os campos e tente de novo.");
  }
  return t("Não foi possível salvar agora. Tente novamente.");
}

function errosDaApi(erro: unknown): { nome?: string; telefone?: string; geral?: string } {
  if (!(erro instanceof ApiError) || erro.code !== "validation_error") return {};
  const detalhes = erro.details;
  if (!detalhes || typeof detalhes !== "object") return {};
  // A rota entrega `details.fieldErrors` (`validateRequest`), mas há caminhos
  // antigos que mandam os campos na raiz. Lê os dois sem quebrar nenhum.
  const brutos = detalhes as Record<string, unknown>;
  const campos = (
    brutos.fieldErrors && typeof brutos.fieldErrors === "object" ? brutos.fieldErrors : brutos
  ) as Record<string, unknown>;
  const primeiro = (valor: unknown): string | undefined => {
    if (typeof valor === "string") return valor;
    if (Array.isArray(valor) && typeof valor[0] === "string") return valor[0];
    return undefined;
  };
  return {
    nome: primeiro(campos.nome),
    telefone: primeiro(campos.telefone),
    geral: primeiro(campos.ativo),
  };
}
