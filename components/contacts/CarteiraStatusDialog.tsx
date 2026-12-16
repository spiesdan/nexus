"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useT } from "@/hooks/i18n/useT";
import {
  CARTEIRA_STATUS,
  CARTEIRA_STATUS_LABEL,
  type CarteiraStatus,
} from "@/lib/contacts/carteira";
import { cn } from "@/lib/utils";

export interface CarteiraStatusDialogProps {
  ids: string[];
  /** Nome do cliente (single) ou "N clientes" (lote). */
  rotuloAlvo: string;
  /** Só no single: o status atual impede confirmar o mesmo valor. */
  statusAtual?: CarteiraStatus | null;
  /** Valor pré-escolhido quando a pessoa já escolheu no seletor da linha. */
  inicial?: CarteiraStatus | null;
  pendente?: boolean;
  erro?: string | null;
  onCancelar: () => void;
  onConfirmar: (status: CarteiraStatus) => void;
}

/**
 * CONFIRMAÇÃO MANUAL DO STATUS RÁPIDO — single e lote (até 50).
 *
 * Nada muda no toque: a pessoa escolhe, lê o efeito e confirma. O texto diz
 * que a alteração vai para a auditoria; o servidor é quem grava (e audita)
 * com o valor anterior e o novo.
 */
export function CarteiraStatusDialog({
  ids,
  rotuloAlvo,
  statusAtual = null,
  inicial = null,
  pendente = false,
  erro = null,
  onCancelar,
  onConfirmar,
}: CarteiraStatusDialogProps) {
  const t = useT();
  // O diálogo é montado a cada abertura: o estado inicial nasce do alvo.
  const [escolhido, setEscolhido] = useState<CarteiraStatus | null>(inicial ?? statusAtual ?? null);

  const lote = ids.length > 1;
  const mesmoStatus = !lote && escolhido !== null && escolhido === statusAtual;
  const podeConfirmar = escolhido !== null && !mesmoStatus && !pendente;

  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o && !pendente) onCancelar();
      }}
    >
      <DialogContent data-testid="carteira-status-dialog">
        <DialogHeader>
          <DialogTitle>
            {lote
              ? `${t("Alterar status de")} ${ids.length} ${t("clientes")}`
              : `${t("Alterar status de")} ${rotuloAlvo}`}
          </DialogTitle>
          <DialogDescription>
            {lote
              ? t(
                  "Escolha o novo status para os clientes selecionados. A mudança fica registrada na auditoria. Contatos anonimizados ou ausentes são ignorados.",
                )
              : t(
                  "Escolha o novo status. A mudança fica registrada na auditoria com o valor anterior e o novo.",
                )}
          </DialogDescription>
        </DialogHeader>

        <fieldset className="space-y-2">
          <legend className="sr-only">{t("Novo status")}</legend>
          {CARTEIRA_STATUS.map((status) => {
            const marcado = escolhido === status;
            const idOpcao = `carteira-status-${status}`;
            return (
              <label
                key={status}
                htmlFor={idOpcao}
                className={cn(
                  "flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm",
                  marcado ? "border-accent bg-accent-soft" : "border-border bg-card",
                )}
              >
                <input
                  id={idOpcao}
                  type="radio"
                  name="carteira-novo-status"
                  value={status}
                  checked={marcado}
                  onChange={() => setEscolhido(status)}
                  disabled={pendente}
                />
                <span className="flex-1">{t(CARTEIRA_STATUS_LABEL[status])}</span>
                {!lote && status === statusAtual ? (
                  <span className="text-xs text-muted-foreground">{t("Atual")}</span>
                ) : null}
              </label>
            );
          })}
        </fieldset>

        {mesmoStatus ? (
          <p className="text-xs text-muted-foreground" role="status">
            {t("Escolha um status diferente do atual para confirmar.")}
          </p>
        ) : null}

        {erro ? (
          <p role="alert" className="text-sm text-error-fg">
            {erro}
          </p>
        ) : null}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancelar} disabled={pendente}>
            {t("Cancelar")}
          </Button>
          <Button
            type="button"
            onClick={() => {
              if (escolhido && podeConfirmar) onConfirmar(escolhido);
            }}
            disabled={!podeConfirmar}
            aria-busy={pendente}
          >
            {pendente ? t("Salvando…") : t("Confirmar status")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
