"use client";

import { useState } from "react";

import { apiClient } from "@/lib/api/client";
import { useT } from "@/hooks/i18n/useT";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { nexusToast } from "@/components/nexus-ui/feedback/nexus-toast";

interface Condicao {
  id: string;
  nome: string;
  dias_prazo: number | null;
  ativo: boolean;
}

function codigoDe(nome: string): string {
  return nome
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 60);
}

/**
 * CONDIÇÕES DE PAGAMENTO NO FINANCEIRO.
 *
 * A mesma tabela que o pedido consome: cadastrar aqui é o que faz a condição
 * aparecer no seletor do novo pedido. Não cria uma segunda verdade.
 */
export function CondicoesDePagamento({
  podeEditar,
  iniciais,
}: {
  podeEditar: boolean;
  iniciais: Condicao[];
}) {
  const t = useT();
  const [nome, setNome] = useState("");
  const [dias, setDias] = useState("");
  const [lista, setLista] = useState<Condicao[]>(iniciais);
  const [salvando, setSalvando] = useState(false);

  async function criar() {
    setSalvando(true);
    try {
      await apiClient.post("/api/v1/payment-methods", {
        tipo: "prazo",
        codigo: codigoDe(nome),
        nome: nome.trim(),
        dias_prazo: dias === "" ? 0 : Number(dias),
      });
      nexusToast.success(t("Condição cadastrada"));
      setNome("");
      setDias("");
      setLista((atual) => [
        ...atual,
        { id: `novo-${Date.now()}`, nome: nome.trim(), dias_prazo: dias === "" ? 0 : Number(dias), ativo: true },
      ]);
    } catch {
      nexusToast.error(t("Não foi possível cadastrar a condição"));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Card className="space-y-4 p-4">
      <div>
        <h2 className="text-base font-medium text-text">{t("Condições de pagamento")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {t("Só as condições cadastradas aqui aparecem no pedido ou orçamento.")}
        </p>
      </div>

      {lista.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("Nenhuma condição cadastrada ainda.")}</p>
      ) : (
        <ul className="divide-y rounded-lg border border-border">
          {lista.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-2 p-3 text-sm">
              <span className="font-medium text-text">{c.nome}</span>
              <span className="flex items-center gap-2">
                <Badge variant="outline">
                  {c.dias_prazo === 0 ? t("à vista") : `${c.dias_prazo ?? 0} ${t("dias")}`}
                </Badge>
                {!c.ativo ? <Badge variant="secondary">{t("inativa")}</Badge> : null}
              </span>
            </li>
          ))}
        </ul>
      )}

      {podeEditar ? (
        <form
          className="grid gap-3 border-t pt-4 sm:grid-cols-[1fr_140px_auto] sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            if (nome.trim().length >= 2) void criar();
          }}
        >
          <div className="space-y-1">
            <Label htmlFor="condicao-nome">{t("Nova condição")}</Label>
            <Input
              id="condicao-nome"
              value={nome}
              maxLength={120}
              placeholder={t("Ex.: 30/60/90 dias")}
              onChange={(e) => setNome(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="condicao-dias">{t("Dias")}</Label>
            <Input
              id="condicao-dias"
              type="number"
              min={0}
              max={365}
              value={dias}
              onChange={(e) => setDias(e.target.value)}
            />
          </div>
          <Button type="submit" disabled={salvando || nome.trim().length < 2}>
            {salvando ? t("Salvando…") : t("Cadastrar")}
          </Button>
        </form>
      ) : null}
    </Card>
  );
}
