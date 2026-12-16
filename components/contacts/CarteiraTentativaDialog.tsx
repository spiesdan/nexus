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
import { Textarea } from "@/components/ui/textarea";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import {
  CARTEIRA_STATUS,
  CARTEIRA_STATUS_LABEL,
  type CarteiraStatus,
} from "@/lib/contacts/carteira";
import type {
  DadosDaProximaAcao,
  DadosDaTentativa,
  TipoDeTentativa,
} from "@/lib/contacts/carteira-acoes";

const ROTULO_DO_TIPO: Record<TipoDeTentativa, string> = {
  visita: "Visita",
  ligacao: "Ligação",
  whatsapp: "WhatsApp",
  email: "E-mail",
  outro: "Outro",
};

export interface EnvioDeTentativa {
  tentativa: DadosDaTentativa;
  /** null/undefined = manter o status atual; nunca marca contatado sozinho. */
  status?: CarteiraStatus | null;
  /** Só aplica a próxima ação quando `alterar` é true. */
  proxima?: (DadosDaProximaAcao & { alterar: boolean }) | null;
}

export interface CarteiraTentativaDialogProps {
  ids: string[];
  rotuloAlvo: string;
  /** Single: status atual, para não oferecer o mesmo status à toa. */
  statusAtual?: CarteiraStatus | null;
  /** Single: próxima ação atual, para mostrar antes de substituir. */
  proximaAtual?: { em: string | null; nota: string | null } | null;
  pendente?: boolean;
  erro?: string | null;
  onCancelar: () => void;
  onConfirmar: (envio: EnvioDeTentativa) => void;
}

function hojeLocal(): string {
  const d = new Date();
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
 * REGISTRAR TENTATIVA — single e lote (até 50).
 *
 * Reaproveita o desenho de `_registrar-atividade.tsx` (meio de contato, data,
 * resultado, observação) e acrescenta, como opcionais, o status rápido e a
 * próxima ação. Nenhum dos dois é assinalado sozinho: o padrão é "manter como
 * está" e "não alterar a próxima ação".
 */
export function CarteiraTentativaDialog({
  ids,
  rotuloAlvo,
  statusAtual = null,
  proximaAtual = null,
  pendente = false,
  erro = null,
  onCancelar,
  onConfirmar,
}: CarteiraTentativaDialogProps) {
  const t = useT();
  const [tipo, setTipo] = useState<TipoDeTentativa>("ligacao");
  const [data, setData] = useState(hojeLocal);
  const [resultado, setResultado] = useState("");
  const [observacao, setObservacao] = useState("");
  const [status, setStatus] = useState<CarteiraStatus | "">("");
  const [proximaEm, setProximaEm] = useState("");
  const [proximaNota, setProximaNota] = useState("");
  const [limparProxima, setLimparProxima] = useState(false);
  const tagDoIdioma = useTagDeIdioma();

  const lote = ids.length > 1;
  const dataOk = dataValida(data);
  const proximaEmValida = proximaEm === "" || dataValida(proximaEm);
  const querAlterarProxima =
    limparProxima || proximaEm.trim() !== "" || proximaNota.trim() !== "";

  function confirmar() {
    if (!dataOk || !proximaEmValida || pendente) return;
    const envio: EnvioDeTentativa = {
      tentativa: {
        tipo,
        resultado: resultado.trim() || undefined,
        observacao: observacao.trim() || undefined,
        ocorrida_em: new Date(`${data}T12:00:00`).toISOString(),
      },
      status: status === "" ? null : status,
    };
    if (querAlterarProxima) {
      envio.proxima = limparProxima
        ? { alterar: true, em: null, nota: null }
        : {
            alterar: true,
            em: proximaEm.trim() !== "" ? proximaEm : null,
            nota: proximaNota.trim() !== "" ? proximaNota : null,
          };
    }
    onConfirmar(envio);
  }

  const opcoesDeStatus = CARTEIRA_STATUS.filter(
    (s) => lote || statusAtual === null || s !== statusAtual,
  );

  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o && !pendente) onCancelar();
      }}
    >
      <DialogContent data-testid="carteira-tentativa-dialog" className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {lote
              ? `${t("Registrar tentativa para")} ${ids.length} ${t("clientes")}`
              : `${t("Registrar tentativa para")} ${rotuloAlvo}`}
          </DialogTitle>
          <DialogDescription>
            {t("O que foi feito com o cliente. Entra no histórico do contato e no relatório de tentativas.")}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="carteira-tentativa-tipo">{t("Meio de contato")}</Label>
              <select
                id="carteira-tentativa-tipo"
                className="h-9 w-full rounded-md border border-border bg-surface px-3 text-sm"
                value={tipo}
                onChange={(e) => setTipo(e.target.value as TipoDeTentativa)}
                disabled={pendente}
              >
                {Object.entries(ROTULO_DO_TIPO).map(([valor, rotulo]) => (
                  <option key={valor} value={valor}>
                    {t(rotulo)}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="carteira-tentativa-data">{t("Data")}</Label>
              <Input
                id="carteira-tentativa-data"
                type="date"
                value={data}
                onChange={(e) => setData(e.target.value)}
                disabled={pendente}
                aria-invalid={!dataOk}
              />
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor="carteira-tentativa-resultado">{t("Resultado")}</Label>
            <Input
              id="carteira-tentativa-resultado"
              maxLength={200}
              placeholder={t("Ex.: pedido fechado, retornar na semana que vem")}
              value={resultado}
              onChange={(e) => setResultado(e.target.value)}
              disabled={pendente}
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="carteira-tentativa-observacao">{t("Observação")}</Label>
            <Textarea
              id="carteira-tentativa-observacao"
              maxLength={2000}
              rows={3}
              value={observacao}
              onChange={(e) => setObservacao(e.target.value)}
              disabled={pendente}
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="carteira-tentativa-status">{t("Status na carteira (opcional)")}</Label>
            <select
              id="carteira-tentativa-status"
              className="h-9 w-full rounded-md border border-border bg-surface px-3 text-sm"
              value={status}
              onChange={(e) => setStatus(e.target.value as CarteiraStatus | "")}
              disabled={pendente}
            >
              <option value="">{t("Manter o status atual")}</option>
              {opcoesDeStatus.map((s) => (
                <option key={s} value={s}>
                  {t(CARTEIRA_STATUS_LABEL[s])}
                </option>
              ))}
            </select>
            <p className="text-xs text-muted-foreground">
              {t("Registrar a tentativa não muda o status sozinho.")}
            </p>
          </div>

          <details className="rounded-md border border-border p-3">
            <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 text-sm font-medium text-foreground">
              <span>{t("Próxima ação (opcional)")}</span>
              <span className="text-xs font-normal text-muted-foreground">
                {querAlterarProxima ? t("será alterada") : t("não alterar")}
              </span>
            </summary>
            <div className="mt-2 space-y-2">
              {!lote && proximaAtual && (proximaAtual.em || proximaAtual.nota) ? (
                <p className="text-xs text-muted-foreground">
                  {t("Próxima ação atual:")}{" "}
                  {proximaAtual.em ? new Date(proximaAtual.em).toLocaleDateString(tagDoIdioma) : "—"}
                  {proximaAtual.nota ? ` · ${proximaAtual.nota}` : ""}
                </p>
              ) : null}
              <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={limparProxima}
                  onChange={(e) => setLimparProxima(e.target.checked)}
                  disabled={pendente}
                />
                <span>{t("Limpar a próxima ação destes clientes")}</span>
              </label>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="carteira-tentativa-proxima-data">{t("Data da próxima ação")}</Label>
                  <Input
                    id="carteira-tentativa-proxima-data"
                    type="date"
                    value={proximaEm}
                    onChange={(e) => setProximaEm(e.target.value)}
                    disabled={pendente || limparProxima}
                    aria-invalid={!proximaEmValida}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="carteira-tentativa-proxima-nota">{t("Nota da próxima ação")}</Label>
                  <Input
                    id="carteira-tentativa-proxima-nota"
                    maxLength={1000}
                    placeholder={t("Ex.: ligar para confirmar o horário")}
                    value={proximaNota}
                    onChange={(e) => setProximaNota(e.target.value)}
                    disabled={pendente || limparProxima}
                  />
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                {t("Deixe em branco para não alterar a próxima ação.")}
              </p>
            </div>
          </details>

          {!dataOk ? (
            <p role="alert" className="text-sm text-error-fg">
              {t("Informe uma data válida para a tentativa.")}
            </p>
          ) : null}
          {!proximaEmValida ? (
            <p role="alert" className="text-sm text-error-fg">
              {t("A data da próxima ação é inválida.")}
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
            onClick={confirmar}
            disabled={pendente || !dataOk || !proximaEmValida}
            aria-busy={pendente}
          >
            {pendente ? t("Registrando…") : t("Registrar tentativa")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
