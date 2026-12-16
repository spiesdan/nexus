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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import { proximaAcaoDoContato, type ContatoDaCarteira } from "@/lib/contacts/carteira";
import type { DadosDaProximaAcao } from "@/lib/contacts/carteira-acoes";

export interface CarteiraProximaAcaoDialogProps {
  contato: ContatoDaCarteira;
  nome: string;
  pendente?: boolean;
  erro?: string | null;
  onCancelar: () => void;
  onConfirmar: (dados: DadosDaProximaAcao) => void;
}

function paraInputData(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const mes = String(d.getMonth() + 1).padStart(2, "0");
  const dia = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mes}-${dia}`;
}

function dataValida(valor: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(valor)) return false;
  const [ano, mes, dia] = valor.split("-").map(Number);
  const d = new Date(Date.UTC(ano ?? 0, (mes ?? 0) - 1, dia ?? 0));
  return (
    d.getUTCFullYear() === ano && d.getUTCMonth() === (mes ?? 0) - 1 && d.getUTCDate() === dia
  );
}

/**
 * EDITAR / LIMPAR A PRÓXIMA AÇÃO de um cliente (`PATCH /api/v1/contacts/[id]`).
 *
 * A data escolhida é um dia civil — o servidor a interpreta ao meio-dia de
 * São Paulo (`AAAA-MM-DD`), o que evita cair no dia anterior em UTC. A nota
 * acompanha a data; "Limpar" zera as duas colunas de uma vez.
 */
export function CarteiraProximaAcaoDialog({
  contato,
  nome,
  pendente = false,
  erro = null,
  onCancelar,
  onConfirmar,
}: CarteiraProximaAcaoDialogProps) {
  const t = useT();
  // O diálogo é montado a cada abertura: parte do que o contato tem hoje.
  const atual = proximaAcaoDoContato(contato);
  const [em, setEm] = useState(() => paraInputData(atual?.em));
  const [nota, setNota] = useState(() => atual?.nota ?? "");
  const [limpar, setLimpar] = useState(false);

  const dataOk = limpar || dataValida(em);

  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o && !pendente) onCancelar();
      }}
    >
      <DialogContent data-testid="carteira-proxima-dialog">
        <DialogHeader>
          <DialogTitle>
            {t("Próxima ação de")} {nome}
          </DialogTitle>
          <DialogDescription>
            {t(
              "Define quando e com qual anotação este cliente deve ser retomado. A data e a nota aparecem na lista e na ficha.",
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={limpar}
              onChange={(e) => setLimpar(e.target.checked)}
              disabled={pendente}
            />
            <span>{t("Limpar a próxima ação")}</span>
          </label>
          <div className="space-y-1">
            <Label htmlFor="carteira-proxima-data">{t("Data")}</Label>
            <Input
              id="carteira-proxima-data"
              type="date"
              value={em}
              onChange={(e) => setEm(e.target.value)}
              disabled={pendente || limpar}
              aria-invalid={!dataOk}
              required
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="carteira-proxima-nota">{t("Nota")}</Label>
            <Input
              id="carteira-proxima-nota"
              maxLength={1000}
              placeholder={t("Ex.: ligar para confirmar o horário")}
              value={nota}
              onChange={(e) => setNota(e.target.value)}
              disabled={pendente || limpar}
            />
          </div>
          {!dataOk ? (
            <p role="alert" className="text-sm text-error-fg">
              {t("Informe uma data válida ou marque Limpar a próxima ação.")}
            </p>
          ) : null}
          {erro ? (
            <p role="alert" className="text-sm text-error-fg">
              {erro}
            </p>
          ) : null}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancelar} disabled={pendente}>
            {t("Cancelar")}
          </Button>
          <Button
            type="button"
            disabled={pendente || !dataOk}
            aria-busy={pendente}
            onClick={() => {
              if (limpar) {
                onConfirmar({ em: null, nota: null });
                return;
              }
              onConfirmar({ em, nota: nota.trim() === "" ? null : nota.trim() });
            }}
          >
            {pendente ? t("Salvando…") : t("Salvar próxima ação")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
