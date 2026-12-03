"use client";

import { useEffect, useState } from "react";

import { Input } from "@/components/ui/input";
import { useT } from "@/hooks/i18n/useT";

/**
 * Busca local do hub de Configurações.
 *
 * A página é longa e a pessoa não sabia que a configuração existia até usar o
 * ⌘K. Este campo filtra os cards já renderizados (sem nova consulta) e esconde
 * a seção que ficou sem nenhum resultado.
 */
export function FiltroDoHub() {
  const t = useT();
  const [q, setQ] = useState("");

  useEffect(() => {
    const termo = q.trim().toLowerCase();
    const cards = document.querySelectorAll<HTMLElement>("[data-hub-card]");
    cards.forEach((card) => {
      const alvo = (card.dataset.hubText ?? "").toLowerCase();
      card.style.display = !termo || alvo.includes(termo) ? "" : "none";
    });
    document.querySelectorAll<HTMLElement>("[data-hub-secao]").forEach((secao) => {
      const visiveis = [...secao.querySelectorAll<HTMLElement>("[data-hub-card]")].some(
        (c) => c.style.display !== "none",
      );
      secao.style.display = visiveis || !termo ? "" : "none";
    });
  }, [q]);

  return (
    <div className="max-w-md">
      <Input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={t("Buscar configuração (ex.: pagamento, marca, LGPD)")}
        aria-label={t("Buscar configuração")}
      />
    </div>
  );
}
