"use client";

import Link from "next/link";

import { useT } from "@/hooks/i18n/useT";

/**
 * Navegação de seções de Clientes: "Todos os clientes" × "Carteira de
 * Clientes". São rotas de verdade (`aria-current="page"`), não abas com estado
 * falso — o visual segue a régua underline do design system.
 */
export function AbasDeClientes({ ativa }: { ativa: "todos" | "carteira" }) {
  const t = useT();
  const abas = [
    { id: "todos" as const, href: "/app/contacts", label: t("Todos os clientes") },
    {
      id: "carteira" as const,
      href: "/app/contacts/carteira",
      label: t("Carteira de Clientes"),
    },
  ];

  return (
    <nav
      aria-label={t("Seções de Clientes")}
      className="-mb-px flex max-w-full gap-1 overflow-x-auto whitespace-nowrap border-b border-border"
    >
      {abas.map((aba) => {
        const ativaEsta = ativa === aba.id;
        return (
          <Link
            key={aba.id}
            href={aba.href}
            aria-current={ativaEsta ? "page" : undefined}
            className={`shrink-0 border-b-2 px-3 py-2 text-sm font-medium transition-colors ${
              ativaEsta
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:border-border hover:text-foreground"
            }`}
          >
            {aba.label}
          </Link>
        );
      })}
    </nav>
  );
}
