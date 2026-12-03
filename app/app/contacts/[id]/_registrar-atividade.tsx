"use client";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import { useT } from "@/hooks/i18n/useT";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { NexusEmptyState } from "@/components/nexus-ui/feedback/NexusEmptyState";
import { nexusToast } from "@/components/nexus-ui/feedback/nexus-toast";
import { ChatCircle } from "@/lib/ui/icons";

export type TipoDeAtividade = "visita" | "ligacao" | "whatsapp" | "email" | "outro";

export interface AtividadeRegistrada {
  id: string;
  contact_id: string | null;
  tipo: TipoDeAtividade;
  resultado: string | null;
  observacao: string | null;
  ocorrida_em: string;
}

const ROTULO_DO_TIPO: Record<TipoDeAtividade, string> = {
  visita: "Visita",
  ligacao: "Ligação",
  whatsapp: "WhatsApp",
  email: "E-mail",
  outro: "Outro",
};

/**
 * Aba HISTÓRICO — atividades registradas à mão (o que foi FEITO), separadas
 * da timeline automática. Espelha "Registrar atividade" do Mercos: meio de
 * contato, resultado e observação, com data.
 */
export function AtividadesDoContato({ contactId }: { contactId: string }) {
  const t = useT();
  const qc = useQueryClient();
  const [aberto, setAberto] = useState(false);
  const [tipo, setTipo] = useState<TipoDeAtividade>("ligacao");
  const [resultado, setResultado] = useState("");
  const [observacao, setObservacao] = useState("");
  const [data, setData] = useState(() => new Date().toISOString().slice(0, 10));

  const atividades = useQuery({
    queryKey: ["contato", contactId, "atividades"],
    queryFn: () =>
      apiClient
        .get<{ data: AtividadeRegistrada[] }>(`/api/v1/atividades?contact_id=${contactId}`)
        .then((r) => (Array.isArray(r.data) ? r.data : [])),
  });

  const salvar = useMutation({
    mutationFn: () =>
      apiClient.post<{ data: AtividadeRegistrada }>("/api/v1/atividades", {
        contact_id: contactId,
        tipo,
        resultado: resultado.trim() || undefined,
        observacao: observacao.trim() || undefined,
        ocorrida_em: new Date(`${data}T12:00:00`).toISOString(),
      }),
    onSuccess: () => {
      nexusToast.success(t("Atividade registrada"));
      setAberto(false);
      setResultado("");
      setObservacao("");
      void qc.invalidateQueries({ queryKey: ["contato", contactId, "atividades"] });
    },
    onError: () => nexusToast.error(t("Não foi possível registrar a atividade")),
  });

  const lista = atividades.data ?? [];

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-text">{t("Atividades registradas")}</h3>
        <Button size="sm" variant="outline" onClick={() => setAberto(true)}>
          {t("Registrar atividade")}
        </Button>
      </div>

      {atividades.isLoading ? null : lista.length === 0 ? (
        <NexusEmptyState
          icon={ChatCircle}
          headline={t("Nenhuma atividade registrada")}
          subcopy={t("Registre a visita, a ligação ou o contato feito com este cliente.")}
        />
      ) : (
        <ul className="divide-y rounded-lg border border-border bg-surface">
          {lista.slice(0, 20).map((a) => (
            <li key={a.id} className="space-y-1 p-3 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">{ROTULO_DO_TIPO[a.tipo] ?? a.tipo}</span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {a.ocorrida_em.slice(0, 10).split("-").reverse().join("/")}
                </span>
              </div>
              {a.resultado && <p className="text-text">{a.resultado}</p>}
              {a.observacao && <p className="text-xs text-muted-foreground">{a.observacao}</p>}
            </li>
          ))}
        </ul>
      )}

      <Dialog open={aberto} onOpenChange={setAberto}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Registrar atividade")}</DialogTitle>
            <DialogDescription>
              {t("O que foi feito com este cliente. Entra no histórico do contato.")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="atividade-tipo">{t("Meio de contato")}</Label>
                <select
                  id="atividade-tipo"
                  className="h-9 w-full rounded-md border border-border bg-surface px-3 text-sm"
                  value={tipo}
                  onChange={(e) => setTipo(e.target.value as TipoDeAtividade)}
                >
                  {Object.entries(ROTULO_DO_TIPO).map(([valor, rotulo]) => (
                    <option key={valor} value={valor}>
                      {t(rotulo)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="atividade-data">{t("Data")}</Label>
                <Input
                  id="atividade-data"
                  type="date"
                  value={data}
                  onChange={(e) => setData(e.target.value)}
                />
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="atividade-resultado">{t("Resultado")}</Label>
              <Input
                id="atividade-resultado"
                maxLength={200}
                placeholder={t("Ex.: pedido fechado, retornar na semana que vem")}
                value={resultado}
                onChange={(e) => setResultado(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="atividade-observacao">{t("Observação")}</Label>
              <Textarea
                id="atividade-observacao"
                maxLength={2000}
                rows={3}
                value={observacao}
                onChange={(e) => setObservacao(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setAberto(false)}>
              {t("Cancelar")}
            </Button>
            <Button
              onClick={() => salvar.mutate()}
              disabled={salvar.isPending || !data}
            >
              {salvar.isPending ? t("Salvando…") : t("Registrar")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
