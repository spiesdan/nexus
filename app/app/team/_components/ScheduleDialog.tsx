"use client";

import { useT } from "@/hooks/i18n/useT";
import { useState } from "react";
import { FUSOS_OFERECIDOS } from "@/lib/tempo/fusos";

import type { AttendantAvailability } from "@/hooks/team/useAttendants";
import type { ScheduleWindow } from "@/lib/schemas/routing";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Plus, Trash } from "@/lib/ui/icons";

const DOW_LABELS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

/** Resumo legível das janelas publicadas (mesmo texto no roster e em “Meus horários”). */
export function summarizeSchedule(windows: ScheduleWindow[], t: (texto: string) => string): string {
  if (windows.length === 0) return t("Não publicado");
  return windows.map((w) => `${t(DOW_LABELS[w.dow] ?? "")} ${w.start}–${w.end}`).join(", ");
}

/**
 * Editor de janela de horário (schedule tz-aware) de um atendente.
 * Usado pelo roster (manager) e pelo cartão “Meus horários” (self-service).
 */
export function ScheduleDialog({
  attendant,
  open,
  onOpenChange,
  onSave,
  isPending,
}: {
  attendant: {
    name: string;
    availability?: Pick<AttendantAvailability, "schedule"> | null;
  };
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onSave: (windows: ScheduleWindow[], timezone: string) => void;
  isPending: boolean;
}) {
  const t = useT();
  const initial = attendant.availability?.schedule;
  const [timezone, setTimezone] = useState(initial?.timezone || "America/Sao_Paulo");
  const [windows, setWindows] = useState<ScheduleWindow[]>(initial?.windows ?? []);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t("Horário de")} {attendant.name}
          </DialogTitle>
          <DialogDescription>
            {t(
              "Sem janelas, o roteamento aceita conversa a qualquer hora — mas a Agenda não oferece NENHUM horário para marcar. Adicione janelas para publicar seus horários de atendimento.",
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="tz">{t("Fuso horário")}</Label>
            {/* Mesma razão do painel anti-banimento, e aqui o custo é maior:
                este fuso é lido por `localMoment`, que LANÇA num fuso inexistente
                — e o atendente com agenda quebrada nunca fica elegível, sem que
                nada na tela diga por quê. */}
            <select
              id="tz"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              className="h-9 w-full rounded-lg border border-input bg-background px-2 text-sm"
            >
              {FUSOS_OFERECIDOS.map((f) => (
                <option key={f.codigo} value={f.codigo}>
                  {f.rotulo} — {f.codigo}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-2">
            {windows.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t("Nenhuma janela publicada — ninguém consegue marcar com esta pessoa.")}
              </p>
            ) : null}
            {windows.map((w, i) => (
              <div key={i} className="flex items-center gap-2">
                <Select
                  value={String(w.dow)}
                  onValueChange={(v) =>
                    setWindows((ws) => ws.map((x, j) => (j === i ? { ...x, dow: Number(v) } : x)))
                  }
                >
                  <SelectTrigger className="w-[90px]" aria-label="Dia da semana">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {DOW_LABELS.map((d, idx) => (
                      <SelectItem key={idx} value={String(idx)}>
                        {d}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  type="time"
                  value={w.start}
                  aria-label={t("Início")}
                  onChange={(e) =>
                    setWindows((ws) =>
                      ws.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)),
                    )
                  }
                />
                <span className="text-muted-foreground">–</span>
                <Input
                  type="time"
                  value={w.end}
                  aria-label="Fim"
                  onChange={(e) =>
                    setWindows((ws) =>
                      ws.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)),
                    )
                  }
                />
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Remover janela"
                  onClick={() => setWindows((ws) => ws.filter((_, j) => j !== i))}
                >
                  <Trash size={18} />
                </Button>
              </div>
            ))}
            <Button
              variant="outline"
              size="sm"
              onClick={() => setWindows((ws) => [...ws, { dow: 1, start: "08:00", end: "18:00" }])}
            >
              <Plus size={16} className="mr-1" /> Adicionar janela
            </Button>
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button disabled={isPending} onClick={() => onSave(windows, timezone)}>
            Salvar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
