"use client";

import Link from "next/link";

import { SidebarMenuButton } from "@/components/ui/sidebar";
import { useT } from "@/hooks/i18n/useT";
import { lerFontePublica } from "@/lib/expedicao-bff/fonte-publica";
import { ArrowSquareOut, FileText, Info } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

/**
 * Rodapé do menu — Z3/C-06: "Código-fonte (AGPL)" e "Sobre e licenças"
 * abaixo de Configurações e acima da versão, em desktop, gaveta mobile e rail.
 *
 * O href de fonte vem do contrato C-06 já resolvido em runtime
 * (`lerFontePublica` lê process.env no SSR e window.__PUBLIC_ENV__.FONTE_PUBLICA
 * no navegador, com o mesmo valor injetado pelo <PublicEnvScript/>). Sem
 * configuração válida não existe link falso: mostra "Não configurado".
 */
export function RodapeAjuda({
  collapsed = false,
  onNavigate,
}: {
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const t = useT();
  const fonte = lerFontePublica();
  const linkClass = collapsed ? "justify-center px-0" : undefined;

  return (
    <nav
      aria-label={t("Ajuda e licenças")}
      data-testid="rodape-ajuda"
      className={cn("flex w-full flex-col gap-0.5", collapsed && "items-center")}
    >
      {fonte ? (
        <SidebarMenuButton
          asChild
          tooltip={collapsed ? t("Código-fonte (AGPL)") : undefined}
          className={linkClass}
        >
          <a
            href={fonte.url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={onNavigate}
            aria-label={collapsed ? t("Código-fonte (AGPL)") : undefined}
            data-testid="rodape-codigo-fonte"
            title={
              collapsed
                ? t("Código-fonte (AGPL)")
                : `${t("Código-fonte (AGPL)")} · ${t("versão")} ${fonte.versao}${
                    fonte.commit ? ` · ${fonte.commit.slice(0, 7)}` : ""
                  }`
            }
          >
            <FileText size={collapsed ? 20 : 18} aria-hidden />
            <span className={collapsed ? "sr-only" : "min-w-0 flex-1 break-words"}>
              {t("Código-fonte (AGPL)")}
            </span>
            {!collapsed ? <ArrowSquareOut size={13} aria-hidden className="shrink-0 opacity-70" /> : null}
          </a>
        </SidebarMenuButton>
      ) : (
        <SidebarMenuButton
          asChild
          tooltip={collapsed ? t("Código-fonte (AGPL): Não configurado") : undefined}
          className={cn(
            linkClass,
            !collapsed &&
              "h-auto min-h-11 py-1.5 lg:h-auto lg:min-h-8 lg:items-center lg:gap-2 lg:py-0",
          )}
        >
          <div
            role="note"
            data-testid="rodape-codigo-fonte-nao-configurado"
            aria-label={collapsed ? t("Código-fonte (AGPL): Não configurado") : undefined}
            title={t("Informação de versão/fonte não configurada")}
            className={cn(
              "cursor-default hover:bg-transparent active:bg-transparent",
              collapsed && "justify-center p-0",
            )}
          >
            <FileText size={collapsed ? 20 : 18} aria-hidden />
            {collapsed ? (
              <span className="sr-only">{t("Código-fonte (AGPL): Não configurado")}</span>
            ) : (
              <span className="min-w-0 leading-4">
                <span className="block text-[13px]">{t("Código-fonte (AGPL)")}</span>
                <span className="block text-[12px] text-sidebar-label">{t("Não configurado")}</span>
              </span>
            )}
          </div>
        </SidebarMenuButton>
      )}
      <SidebarMenuButton
        asChild
        tooltip={collapsed ? t("Sobre e licenças") : undefined}
        className={linkClass}
      >
        <Link
          href="/ajuda/sobre"
          prefetch={false}
          onClick={onNavigate}
          aria-label={collapsed ? t("Sobre e licenças") : undefined}
          data-testid="rodape-sobre-licencas"
        >
          <Info size={collapsed ? 20 : 18} aria-hidden />
          <span className={collapsed ? "sr-only" : "min-w-0 flex-1 break-words"}>
            {t("Sobre e licenças")}
          </span>
        </Link>
      </SidebarMenuButton>
    </nav>
  );
}
