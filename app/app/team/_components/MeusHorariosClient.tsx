"use client";

import { useT } from "@/hooks/i18n/useT";
import { useState } from "react";

import {
  useAttendants,
  useUpdateAvailability,
  type AttendantAvailability,
} from "@/hooks/team/useAttendants";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Clock } from "@/lib/ui/icons";
import { ScheduleDialog, summarizeSchedule } from "./ScheduleDialog";

/**
 * “Meus horários” (D1-04): o próprio atendente agent+ publica a jornada sem
 * depender de um gerente. Expõe SÓ `schedule` — capacidade e disponibilidade
 * continuam no roster de manager.
 */
export function MeusHorariosClient({ userId }: { userId: string }) {
  const t = useT();
  const avail = useAttendants();
  const patch = useUpdateAvailability();
  const [open, setOpen] = useState(false);

  const minha: AttendantAvailability | undefined = avail.data?.data.find(
    (a) => a.user_id === userId,
  );
  const windows = minha?.schedule?.windows ?? [];
  const nome = minha?.name ?? minha?.email ?? t("Você");

  return (
    <Card data-testid="meus-horarios">
      <CardHeader>
        <CardTitle>{t("Meus horários")}</CardTitle>
      </CardHeader>
      <CardContent>
        {avail.isLoading ? (
          <Skeleton className="h-10 w-full max-w-md" />
        ) : avail.isError ? (
          <p className="text-sm text-destructive" role="alert">
            {t("Erro ao carregar meus horários.")}
          </p>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-sm text-muted-foreground" data-testid="meus-horarios-resumo">
              {summarizeSchedule(windows, t)}
            </span>
            <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
              <Clock size={16} className="mr-1" /> {t("Editar horário")}
            </Button>
          </div>
        )}
      </CardContent>

      {open ? (
        <ScheduleDialog
          attendant={{ name: nome, availability: minha ?? null }}
          open={open}
          onOpenChange={(o) => setOpen(o)}
          isPending={patch.isPending}
          onSave={(novasJanelas, timezone) =>
            patch.mutate(
              {
                userId,
                patch: { schedule: { timezone, windows: novasJanelas } },
              },
              { onSuccess: () => setOpen(false) },
            )
          }
        />
      ) : null}
    </Card>
  );
}
