"use client";

import { useEffect, useState } from "react";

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
import { TOTPInput } from "@/components/auth/TOTPInput";
import { MfaEnrollModal } from "@/components/auth/MfaEnrollModal";
import { NexusErrorState } from "@/components/nexus-ui/feedback/NexusErrorState";
import { NexusLoading } from "@/components/nexus-ui/feedback/NexusLoading";
import { nexusToast as toast } from "@/components/nexus-ui/feedback/nexus-toast";
import { useConfirmar } from "@/components/nexus-ui/forms/ConfirmacaoProvider";
import { useT } from "@/hooks/i18n/useT";
import {
  ehFaltaDeMfa,
  useAprovarVinculo,
  useEmitirCodigoDeVinculo,
  useRecusarVinculo,
  useRevogarVinculo,
  useVinculosDeTelefone,
  type CodigoDeVinculo,
  type VinculoDeTelefone as Vinculo,
} from "@/hooks/settings/useVinculoDeTelefone";
import { provarMfaNoTurno } from "@/app/actions/settings/provarMfaNoTurno";
import { ApiError } from "@/lib/api/types";
import { copyToClipboard } from "@/lib/clipboard";
import { codigoEmGrupos, telefoneLegivel } from "@/lib/telefone/formato";

/**
 * TELEFONE DO WHATSAPP — ato 1 (emitir código) e ato 3 (aprovar/recusar/
 * revogar) na mesma tela, porque são o mesmo assunto para o dono: "o número
 * que pode confirmar minhas ações".
 *
 * Regras que a tela não negocia:
 *   - o número inteiro aparece SÓ no diálogo de aprovação. Na lista, sempre o
 *     `phone_masked` que o servidor devolveu;
 *   - o código de vínculo nunca vai para URL, log ou toast. Ele aparece uma
 *     vez, para ser copiado ao WhatsApp;
 *   - aprovar exige prova de identidade AGORA, e ela mora na SESSÃO (aal2
 *     fresco), nunca no corpo do pedido. Sem segundo fator cadastrado a tela
 *     não oferece atalho por senha: manda ativar a verificação em duas etapas;
 *   - nada acontece sozinho: sem vínculo, a tela explica; com pedido
 *     pendente, quem decide é o dono.
 */

interface Prova {
  codigo: string;
}

function mensagemDoErro(erro: unknown, t: (texto: string) => string): string {
  if (erro instanceof ApiError) {
    if (erro.code === "mfa_invalid") return t("Código de verificação inválido. Tente de novo.");
    // A prova venceu entre o diálogo e o POST (ou a sessão foi elevada noutra
    // aba e voltou a aal1). O diálogo continua aberto: é aqui que se prova de
    // novo, então a mensagem manda repetir o código em vez de dizer "tente
    // novamente" sem dizer o quê.
    if (ehFaltaDeMfa(erro))
      return t("Sua confirmação expirou. Digite o código do autenticador de novo.");
    if (erro.code === "mfa_locked") return t("Muitas tentativas. Aguarde alguns minutos.");
    if (erro.code === "rate_limited") return t("Muitas tentativas. Aguarde alguns minutos.");
    if (erro.code === "numero_em_uso") return t("Este número já está vinculado a outra pessoa.");
    if (erro.code === "codigo_expirado")
      return t("O código expirou. Gere um novo e envie de novo pelo WhatsApp.");
  }
  return t("Não foi possível concluir agora. Tente novamente.");
}

/**
 * Diálogo de prova de identidade — usado para EMITIR o código e para APROVAR
 * um pedido. A diferença é só o que o botão faz depois da prova.
 */
function DialogoDeProva({
  aberto,
  titulo,
  descricao,
  numeroCompleto,
  rotuloConfirmar,
  pendente,
  erro,
  onConfirmar,
  onFechar,
}: {
  aberto: boolean;
  titulo: string;
  descricao: string;
  numeroCompleto?: string;
  rotuloConfirmar: string;
  pendente: boolean;
  erro: string | null;
  onConfirmar: (prova: Prova) => void;
  onFechar: () => void;
}) {
  const t = useT();
  // A instância é remontada a cada abertura (ver `key` no pai), então o campo
  // nasce vazio sem `setState` dentro de efeito.
  const [codigo, setCodigo] = useState("");

  const podeConfirmar = codigo.length === 6;

  return (
    <Dialog open={aberto} onOpenChange={(valor) => (!valor ? onFechar() : undefined)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{titulo}</DialogTitle>
          <DialogDescription>{descricao}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {numeroCompleto ? (
            <div className="rounded-lg border border-border bg-surface-elevated px-3 py-2">
              <p className="text-xs text-muted-foreground">{t("Número que pediu o vínculo")}</p>
              <p className="mt-0.5 font-mono text-lg font-semibold tracking-tight">
                {telefoneLegivel(numeroCompleto)}
              </p>
            </div>
          ) : null}

          <div className="space-y-2">
            <p className="text-sm">{t("Digite o código do seu aplicativo autenticador.")}</p>
            <TOTPInput
              value={codigo}
              onChange={setCodigo}
              disabled={pendente}
              autoFocus
              hasError={Boolean(erro)}
            />
          </div>

          {erro ? (
            <p role="alert" className="text-sm text-destructive">
              {erro}
            </p>
          ) : null}
        </div>

        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onFechar} disabled={pendente}>
            {t("Cancelar")}
          </Button>
          <Button
            type="button"
            disabled={pendente || !podeConfirmar}
            onClick={() => onConfirmar({ codigo })}
          >
            {pendente ? t("Confirmando…") : rotuloConfirmar}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Contagem regressiva do código. Sem data localizada: é duração, não data. */
function ValidadeDoCodigo({ expiraEm }: { expiraEm: string }) {
  const t = useT();
  const [restanteMs, setRestanteMs] = useState<number | null>(null);

  useEffect(() => {
    const alvo = new Date(expiraEm).getTime();
    const atualizar = () => setRestanteMs(Math.max(0, alvo - Date.now()));
    atualizar();
    const intervalo = setInterval(atualizar, 1000);
    return () => clearInterval(intervalo);
  }, [expiraEm]);

  if (restanteMs === null) return null;

  if (restanteMs <= 0) {
    return (
      <p className="text-xs text-warning-fg" role="status">
        {t("Este código expirou. Gere outro para continuar.")}
      </p>
    );
  }

  const segundos = Math.ceil(restanteMs / 1000);
  const minutos = Math.floor(segundos / 60);
  const resto = String(segundos % 60).padStart(2, "0");

  return (
    <p className="text-xs text-muted-foreground" role="status">
      {t("Válido por")} {minutos}:{resto}
    </p>
  );
}

export function VinculoDeTelefone({ mfaEnrolled }: { mfaEnrolled: boolean }) {
  const t = useT();
  const confirmar = useConfirmar();
  const { data: vinculos, isLoading, isError, refetch } = useVinculosDeTelefone();
  const emitir = useEmitirCodigoDeVinculo();
  const aprovar = useAprovarVinculo();
  const recusar = useRecusarVinculo();
  const revogar = useRevogarVinculo();

  const [codigoGerado, setCodigoGerado] = useState<CodigoDeVinculo | null>(null);
  const [dialogoDeEmissao, setDialogoDeEmissao] = useState(false);
  const [aprovando, setAprovando] = useState<Vinculo | null>(null);
  // Recusar e revogar também são decisões de segurança: a API exige a prova na
  // sessão nas TRÊS mutações (`docs/architecture/vinculo-telefone-usuario.md`).
  // Sem isto a ação morria em 403 `mfa_required` e sobrava um toast genérico,
  // sem nenhum caminho para provar de novo.
  const [pedindoProva, setPedindoProva] = useState<{
    acao: "recusar" | "revogar";
    vinculo: Vinculo;
  } | null>(null);
  const [ativandoMfa, setAtivandoMfa] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const pendente = vinculos?.find((v) => v.status === "pending") ?? null;
  const ativo = vinculos?.find((v) => v.status === "active") ?? null;

  async function provarIdentidade(prova: Prova): Promise<boolean> {
    const resultado = await provarMfaNoTurno(prova.codigo);
    if (resultado.ok) return true;
    setErro(
      resultado.error === "mfa_locked"
        ? t("Muitas tentativas. Aguarde alguns minutos.")
        : resultado.error === "mfa_required"
          ? t("Ative a verificação em duas etapas para confirmar esta ação.")
          : t("Código de verificação inválido. Tente de novo."),
    );
    return false;
  }

  async function emitirCodigo(prova: Prova) {
    setErro(null);
    if (!(await provarIdentidade(prova))) return;
    try {
      const resposta = await emitir.mutateAsync();
      setCodigoGerado(resposta.data);
      setDialogoDeEmissao(false);
      toast.success(t("Código gerado."));
    } catch (e) {
      setErro(mensagemDoErro(e, t));
    }
  }

  async function aprovarPedido(prova: Prova) {
    if (!aprovando) return;
    setErro(null);
    if (!(await provarIdentidade(prova))) return;
    try {
      await aprovar.mutateAsync(aprovando.id);
      toast.success(t("Telefone vinculado."));
      setAprovando(null);
    } catch (e) {
      setErro(mensagemDoErro(e, t));
    }
  }

  async function recusarPedido(vinculo: Vinculo) {
    const ok = await confirmar({
      title: t("Recusar o vínculo deste número?"),
      description: t(
        "O pedido é apagado. Se foi você quem enviou o código, vai precisar gerar outro. A confirmação pede o código do autenticador.",
      ),
      confirmLabel: t("Continuar"),
      cancelLabel: t("Voltar"),
      danger: true,
    });
    if (!ok) return;
    setErro(null);
    setPedindoProva({ acao: "recusar", vinculo });
  }

  async function revogarVinculo(vinculo: Vinculo) {
    const ok = await confirmar({
      title: t("Revogar o vínculo deste número?"),
      description: t(
        "Você deixa de conseguir confirmar ações pelo WhatsApp com este número. O histórico de vínculos anteriores não é apagado. A confirmação pede o código do autenticador.",
      ),
      confirmLabel: t("Continuar"),
      cancelLabel: t("Voltar"),
      danger: true,
    });
    if (!ok) return;
    setErro(null);
    setPedindoProva({ acao: "revogar", vinculo });
  }

  /**
   * Recusar e revogar DEPOIS da prova — mesmas regras da aprovação: a prova vai
   * na sessão, nunca no corpo. Se a API devolver `mfa_required`, o diálogo fica
   * aberto com a mensagem de repetir o código (o `mensagemDoErro` cuida disso),
   * em vez de fechar e deixar a pessoa sem saída.
   */
  async function executarComProva(prova: Prova) {
    if (!pedindoProva) return;
    setErro(null);
    if (!(await provarIdentidade(prova))) return;
    const { acao, vinculo } = pedindoProva;
    try {
      if (acao === "recusar") {
        await recusar.mutateAsync(vinculo.id);
        toast.success(t("Pedido recusado."));
      } else {
        await revogar.mutateAsync(vinculo.id);
        toast.success(t("Vínculo revogado."));
      }
      setPedindoProva(null);
    } catch (e) {
      setErro(mensagemDoErro(e, t));
    }
  }

  const estado = isLoading ? (
    <NexusLoading label={t("Carregando o telefone vinculado…")} />
  ) : isError ? (
    <NexusErrorState
      title={t("Não foi possível ler o vínculo do telefone")}
      description={t("Nada foi alterado. Tente carregar de novo.")}
      onRetry={() => void refetch()}
    />
  ) : (
    <div className="space-y-3">
      {/* Vazio */}
      {!pendente && !ativo ? (
        <p className="text-sm text-muted-foreground">
          {t(
            "Nenhum telefone vinculado. Confirme seu número pelo WhatsApp para poder aprovar ações pelo celular.",
          )}
        </p>
      ) : null}

      {/* Pendente: mascarado aqui, inteiro só no diálogo de aprovação */}
      {pendente ? (
        <div className="rounded-lg border border-border bg-surface-elevated p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-medium">
                {t("Pedido de vínculo aguardando você")}
              </p>
              <p className="mt-0.5 font-mono text-sm text-muted-foreground">
                {pendente.phone_masked}
              </p>
            </div>
            <Badge variant="warning">{t("Pendente")}</Badge>
          </div>
          {!mfaEnrolled ? (
            <p className="mt-3 text-xs text-muted-foreground">
              {t(
                "Ative a verificação em duas etapas para aprovar este número. A confirmação exige o código do autenticador.",
              )}
            </p>
          ) : null}
          <div className="mt-3 flex flex-wrap gap-2">
            {mfaEnrolled ? (
              <Button
                size="sm"
                onClick={() => {
                  setErro(null);
                  setAprovando(pendente);
                }}
              >
                {t("Revisar e aprovar")}
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="ghost"
              disabled={recusar.isPending}
              onClick={() => void recusarPedido(pendente)}
            >
              {t("Recusar")}
            </Button>
          </div>
        </div>
      ) : null}

      {/* Ativo */}
      {ativo ? (
        <div className="rounded-lg border border-border bg-surface-elevated p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-medium">{t("Número vinculado")}</p>
              <p className="mt-0.5 font-mono text-sm text-muted-foreground">
                {ativo.phone_masked}
              </p>
            </div>
            <Badge variant="success">{t("Ativo")}</Badge>
          </div>
          <div className="mt-3">
            <Button
              size="sm"
              variant="outline"
              disabled={revogar.isPending}
              onClick={() => void revogarVinculo(ativo)}
            >
              {revogar.isPending ? t("Revogando…") : t("Revogar vínculo")}
            </Button>
          </div>
        </div>
      ) : null}

      {/* Código recém-gerado: aparece UMA vez; não vai para URL nem log */}
      {codigoGerado ? (
        <div className="rounded-lg border border-border bg-surface p-3" aria-live="polite">
          <p className="text-sm font-medium">{t("Envie este código pelo WhatsApp da empresa")}</p>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <span className="font-mono text-2xl font-semibold tracking-[0.2em]">
              {codigoEmGrupos(codigoGerado.code)}
            </span>
            <Button
              size="sm"
              variant="outline"
              onClick={async () => {
                if (await copyToClipboard(`vincular ${codigoGerado.code}`)) {
                  toast.success(t("Código copiado."));
                }
              }}
            >
              {t("Copiar código")}
            </Button>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            {t("Mensagem a enviar:")}{" "}
            <span className="font-mono">vincular {codigoGerado.code}</span>
          </p>
          <ValidadeDoCodigo expiraEm={codigoGerado.expires_at} />
          <p className="mt-1 text-xs text-muted-foreground">
            {t("Se você gerar outro código, este deixa de valer.")}
          </p>
          <p className="mt-2 text-xs text-muted-foreground">
            {t(
              "O código não cria vínculo sozinho: o número que enviar a mensagem aparece aqui para você aprovar.",
            )}
          </p>
        </div>
      ) : null}

      {!mfaEnrolled ? (
        <div className="rounded-lg border border-warning-bg bg-warning-bg/40 p-3">
          <p className="text-sm font-medium">{t("Falta ativar a verificação em duas etapas")}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {t(
              "O vínculo do telefone usa a mesma proteção da sua conta: sem o código do autenticador não dá para emitir nem aprovar. Ative primeiro e volte para cá.",
            )}
          </p>
          <Button className="mt-2" size="sm" onClick={() => setAtivandoMfa(true)}>
            {t("Ativar verificação em duas etapas")}
          </Button>
        </div>
      ) : !ativo ? (
        <Button
          size="sm"
          variant={pendente ? "outline" : "default"}
          disabled={emitir.isPending}
          onClick={() => {
            setErro(null);
            setDialogoDeEmissao(true);
          }}
        >
          {codigoGerado ? t("Gerar outro código") : t("Gerar código de vínculo")}
        </Button>
      ) : null}
    </div>
  );

  return (
    <Card className="hover-raise space-y-3 p-6" data-testid="cartao-vinculo-telefone">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold">{t("Telefone do WhatsApp")}</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {t(
              "Liga este número à sua conta para confirmar ações pelo WhatsApp. Não serve para entrar no sistema: entrar continua sendo e-mail e senha.",
            )}
          </p>
        </div>
      </div>

      {ativandoMfa ? (
        <MfaEnrollModal motivo="escolha" onFechar={() => setAtivandoMfa(false)} />
      ) : null}

      {estado}

      <DialogoDeProva
        key={dialogoDeEmissao ? "emissao-aberta" : "emissao-fechada"}
        aberto={dialogoDeEmissao}
        titulo={t("Gerar código de vínculo")}
        descricao={t(
          "Confirme que é você. O código vale por 10 minutos e é mostrado uma única vez.",
        )}
        rotuloConfirmar={t("Gerar código")}
        pendente={emitir.isPending}
        erro={erro}
        onConfirmar={(prova) => void emitirCodigo(prova)}
        onFechar={() => {
          setDialogoDeEmissao(false);
          setErro(null);
        }}
      />

      <DialogoDeProva
        key={aprovando?.id ?? "aprovacao-fechada"}
        aberto={Boolean(aprovando)}
        titulo={t("Aprovar vínculo do telefone")}
        descricao={t(
          "Confira o número abaixo. Ao aprovar, este telefone passa a poder confirmar ações da sua conta pelo WhatsApp.",
        )}
        numeroCompleto={aprovando?.phone_e164}
        rotuloConfirmar={t("Aprovar este número")}
        pendente={aprovar.isPending}
        erro={erro}
        onConfirmar={(prova) => void aprovarPedido(prova)}
        onFechar={() => {
          setAprovando(null);
          setErro(null);
        }}
      />

      <DialogoDeProva
        key={pedindoProva ? `${pedindoProva.acao}-${pedindoProva.vinculo.id}` : "acao-fechada"}
        aberto={Boolean(pedindoProva)}
        titulo={
          pedindoProva?.acao === "revogar"
            ? t("Revogar o vínculo deste número")
            : t("Recusar o vínculo deste número")
        }
        descricao={
          pedindoProva?.acao === "revogar"
            ? t(
                "Você deixa de conseguir confirmar ações pelo WhatsApp com este número. O histórico não é apagado. Confirme com o código do autenticador.",
              )
            : t(
                "O pedido será apagado. Se foi você quem enviou o código, vai precisar gerar outro. Confirme com o código do autenticador.",
              )
        }
        rotuloConfirmar={
          pedindoProva?.acao === "revogar" ? t("Revogar vínculo") : t("Recusar pedido")
        }
        pendente={recusar.isPending || revogar.isPending}
        erro={erro}
        onConfirmar={(prova) => void executarComProva(prova)}
        onFechar={() => {
          setPedindoProva(null);
          setErro(null);
        }}
      />
    </Card>
  );
}
