"use client";
import Link from "next/link";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { useT } from "@/hooks/i18n/useT";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { ConnectionHealthDot } from "@/components/connections/ConnectionHealthDot";
import { VersionFooter } from "@/components/shell/VersionFooter";
import { RodapeAjuda } from "@/components/shell/RodapeAjuda";
import { useMarcaDaInstalacao } from "@/lib/branding/contexto";
import { GRUPO_NO_RODAPE, hrefParaAtivo, NAV_GROUPS, sidebarGroups } from "@/lib/navigation/registry";
import { cn } from "@/lib/utils";
import { ArrowDown, ArrowRight, Gear, Sparkle, X } from "@/lib/ui/icons";
import {
  Sidebar as SidebarPrimitive,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
  useSidebarOptional,
  useSidebarSurface,
} from "@/components/ui/sidebar";

/**
 * Ativo único do menu: `/app` e o hub `/app/ai` por igualdade exata; os
 * demais por rota fechada + subrotas (`/app/pedidos/123`).
 */
export function isNavActive(href: string, pathname: string): boolean {
  if (href === "/app" || href === "/app/ai") return pathname === href;
  return pathname === href || pathname.startsWith(href + "/");
}

function SidebarInner() {
  const t = useT();
  const pathname = usePathname() ?? "";
  const { user, activeOrg, expedicaoHref } = useAuth();
  const brand = useMarcaDaInstalacao();
  const { open, toggleSidebar, state, isMobile, openMobile, setOpenMobile } = useSidebar();
  const surface = useSidebarSurface();
  const collapsed = !isMobile && state === "collapsed";

  const grupos = sidebarGroups(
    user.is_platform_admin,
    activeOrg?.role ?? null,
    expedicaoHref,
  ).filter(({ group }) => group.id !== GRUPO_NO_RODAPE);
  const rodape = NAV_GROUPS.find((g) => g.id === GRUPO_NO_RODAPE)?.hub;

  // A marca vem do banco (organização > instalação), nunca fixa.
  const nome = activeOrg?.marca?.nome ?? brand.name;
  const logo = activeOrg?.marca?.logoUrl || brand.logoUrl;
  const inicial = [...nome][0]?.toUpperCase() ?? brand.initial;

  const headerTriggerRef = useRef<HTMLButtonElement>(null);
  const railTriggerRef = useRef<HTMLButtonElement>(null);
  const focusNext = useRef<"header" | "rail" | null>(null);
  const prevOpen = useRef(open);
  const navRef = useRef<HTMLElement>(null);
  const [maisAbaixo, setMaisAbaixo] = useState(false);

  // Sinal de rolagem do menu: aparece só quando ainda há itens abaixo da dobra.
  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const atualizar = () =>
      setMaisAbaixo(nav.scrollHeight - nav.scrollTop - nav.clientHeight > 4);
    atualizar();
    nav.addEventListener("scroll", atualizar, { passive: true });
    const observador =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(atualizar) : null;
    observador?.observe(nav);
    return () => {
      nav.removeEventListener("scroll", atualizar);
      observador?.disconnect();
    };
  }, [open, collapsed, isMobile, pathname]);

  useEffect(() => {
    if (prevOpen.current === open) return;
    const target = focusNext.current;
    focusNext.current = null;
    prevOpen.current = open;
    if (!target) return;
    const run = () => {
      (target === "header" ? headerTriggerRef : railTriggerRef).current?.focus();
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
    else setTimeout(run, 0);
  }, [open]);

  const fecharNoMobile = () => {
    if (isMobile || openMobile) setOpenMobile(false);
  };

  const navId = surface === "mobile" ? "sidebar-nav-mobile" : "sidebar-nav-desktop";

  return (
    <SidebarPrimitive
      mobileTitle={t("Navegação principal")}
      desktopClassName="sticky top-0 h-dvh shrink-0"
      aria-label={t("Menu lateral")}
    >
      <SidebarHeader
        className={cn(
          "justify-between",
          collapsed && "justify-center px-2",
        )}
      >
        <Link
          href="/app"
          prefetch={false}
          title={nome}
          onClick={fecharNoMobile}
          className={cn(
            "flex min-h-11 min-w-0 items-center gap-2 rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--sidebar-ring)] lg:min-h-9",
            !collapsed && "flex-1",
            collapsed && "justify-center",
          )}
        >
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={logo}
              alt={nome}
              className={cn(
                "object-contain",
                collapsed ? "h-8 w-8 max-w-8" : "max-h-8 w-auto max-w-[168px]",
              )}
            />
          ) : collapsed ? (
            <>
              <span
                aria-hidden
                className="flex h-8 w-8 items-center justify-center rounded-full bg-sidebar-primary text-[15px] leading-5 font-[650] text-sidebar-primary-foreground"
              >
                {inicial}
              </span>
              <span className="sr-only">{nome}</span>
            </>
          ) : (
            <span className="truncate text-[15px] leading-5 font-[650] text-sidebar-foreground">
              {nome}
            </span>
          )}
        </Link>
        {!collapsed && !isMobile ? (
          <SidebarTrigger
            ref={headerTriggerRef}
            onClick={() => {
              focusNext.current = "rail";
            }}
          />
        ) : null}
        {isMobile ? (
          <DialogPrimitive.Close asChild>
            <button
              type="button"
              aria-label={t("Fechar menu")}
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-sidebar-icon transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--sidebar-ring)]"
            >
              <X size={20} aria-hidden />
            </button>
          </DialogPrimitive.Close>
        ) : null}
      </SidebarHeader>

      <SidebarContent className="relative">
        <nav
          ref={navRef}
          id={navId}
          aria-label={t("Navegação principal")}
          className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-2 pt-2 pb-1.5"
        >
          {grupos.map(({ group, items }) => {
            const tituloId = `nav-grupo-${group.id}-${surface}`;
            return (
              <SidebarGroup
                key={group.id}
                className={cn(
                  "mt-0.5 first:mt-0",
                  collapsed && "border-t border-sidebar-divider pt-1.5 first:border-t-0 first:pt-0",
                )}
              >
                {!collapsed ? (
                  <SidebarGroupLabel asChild>
                    <h2 id={tituloId}>
                      {t(group.label)}
                      <span aria-hidden className="h-px flex-1 bg-sidebar-divider" />
                    </h2>
                  </SidebarGroupLabel>
                ) : null}
                <SidebarGroupContent>
                  <SidebarMenu
                    aria-labelledby={collapsed ? undefined : tituloId}
                    aria-label={collapsed ? t(group.label) : undefined}
                    className={collapsed ? "items-center gap-0.5" : "gap-0.5"}
                  >
                    {items.map((item) => {
                      const active = isNavActive(hrefParaAtivo(item.href), pathname);
                      const Icon = item.icon;
                      return (
                        <SidebarMenuItem key={item.href}>
                          <SidebarMenuButton
                            asChild
                            isActive={active}
                            tooltip={collapsed ? t(item.label) : undefined}
                          >
                            <Link
                              href={item.href}
                              prefetch={false}
                              aria-current={active ? "page" : undefined}
                              onClick={fecharNoMobile}
                            >
                              <Icon
                                size={collapsed ? 20 : 18}
                                weight={active ? "fill" : "regular"}
                                aria-hidden
                              />
                              <span className={collapsed ? "sr-only" : "truncate"}>
                                {t(item.label)}
                              </span>
                              {item.healthDot ? (
                                <ConnectionHealthDot
                                  className={cn(collapsed ? "absolute top-1 right-1" : "ml-auto")}
                                />
                              ) : null}
                            </Link>
                          </SidebarMenuButton>
                        </SidebarMenuItem>
                      );
                    })}
                    {group.hub ? (
                      <SidebarMenuItem>
                        <SidebarMenuButton
                          asChild
                          isActive={isNavActive(group.hub.href, pathname)}
                          tooltip={collapsed ? t(group.hub.label) : undefined}
                        >
                          <Link
                            href={group.hub.href}
                            prefetch={false}
                            aria-current={
                              isNavActive(group.hub.href, pathname) ? "page" : undefined
                            }
                            onClick={fecharNoMobile}
                          >
                            <Sparkle
                              size={collapsed ? 20 : 18}
                              weight={isNavActive(group.hub.href, pathname) ? "fill" : "regular"}
                              aria-hidden
                            />
                            <span className={collapsed ? "sr-only" : "truncate"}>
                              {t(group.hub.label)}
                            </span>
                            {!collapsed ? (
                              <ArrowRight size={14} aria-hidden className="ml-auto shrink-0" />
                            ) : null}
                          </Link>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    ) : null}
                  </SidebarMenu>
                </SidebarGroupContent>
              </SidebarGroup>
            );
          })}
        </nav>
        {!collapsed && maisAbaixo ? (
          <div
            aria-hidden
            data-testid="sidebar-sinal-rolagem"
            className="pointer-events-none absolute inset-x-0 bottom-0 flex h-8 items-end justify-center bg-gradient-to-t from-sidebar via-sidebar/95 to-transparent pb-1 text-sidebar-label"
          >
            <ArrowDown size={14} aria-hidden />
          </div>
        ) : null}
      </SidebarContent>

      <SidebarFooter className={cn(collapsed ? "gap-0 py-1 pb-1.5" : "gap-0.5")}>
        {rodape ? (
          <SidebarMenuButton
            asChild
            isActive={pathname === rodape.href || pathname.startsWith(rodape.href + "/")}
            tooltip={collapsed ? t(rodape.label) : undefined}
          >
            <Link
              href={rodape.href}
              prefetch={false}
              aria-current={
                pathname === rodape.href || pathname.startsWith(rodape.href + "/")
                  ? "page"
                  : undefined
              }
              onClick={fecharNoMobile}
            >
              <Gear size={collapsed ? 20 : 18} aria-hidden />
              <span className={collapsed ? "sr-only" : "truncate"}>{t(rodape.label)}</span>
            </Link>
          </SidebarMenuButton>
        ) : null}
        <RodapeAjuda collapsed={collapsed} onNavigate={fecharNoMobile} />
        {collapsed ? (
          <SidebarTrigger
            ref={railTriggerRef}
            placement="rail"
            onClick={() => {
              focusNext.current = "header";
            }}
          />
        ) : null}
        <VersionFooter collapsed={collapsed} onNavigate={fecharNoMobile} />
      </SidebarFooter>

      <SidebarRail
        label={open ? t("Recolher menu") : t("Expandir menu")}
        title={`${open ? t("Recolher menu") : t("Expandir menu")} (⌘B / Ctrl+B)`}
        onClick={() => {
          focusNext.current = open ? "rail" : "header";
          toggleSidebar();
        }}
      />
    </SidebarPrimitive>
  );
}

/**
 * Sidebar (casca fina): primitivas shadcn em components/ui/sidebar.tsx e a
 * projeção única de `sidebarGroups`/`GRUPO_NO_RODAPE`. Aceita `collapsed` para
 * compatibilidade com testes/SSR isolados — fora de um SidebarProvider cria um
 * provider local controlado pelo prop.
 */
export function Sidebar({ collapsed, className }: { collapsed?: boolean; className?: string }) {
  const ctx = useSidebarOptional();
  if (!ctx) {
    return (
      <SidebarProvider open={collapsed === undefined ? true : !collapsed} className={className}>
        <SidebarInner />
      </SidebarProvider>
    );
  }
  return <SidebarInner />;
}
