"use client";

import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Slot } from "@radix-ui/react-slot";

import { cn } from "@/lib/utils";
import { useT } from "@/hooks/i18n/useT";
import { CaretDoubleLeft, CaretDoubleRight, List } from "@/lib/ui/icons";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

export const SIDEBAR_WIDTH = "248px";
export const SIDEBAR_WIDTH_ICON = "56px";
export const SIDEBAR_WIDTH_MOBILE = "20rem";
export const SIDEBAR_MOBILE_BREAKPOINT = 1024;

function subscribeViewport(onChange: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => undefined;
  const mql = window.matchMedia(`(max-width: ${SIDEBAR_MOBILE_BREAKPOINT - 1}px)`);
  mql.addEventListener?.("change", onChange);
  window.addEventListener("resize", onChange);
  return () => {
    mql.removeEventListener?.("change", onChange);
    window.removeEventListener("resize", onChange);
  };
}

function isMobileSnapshot(): boolean {
  return typeof window !== "undefined" && window.innerWidth < SIDEBAR_MOBILE_BREAKPOINT;
}

export function useIsMobile(): boolean {
  return React.useSyncExternalStore(subscribeViewport, isMobileSnapshot, () => false);
}

export interface SidebarContextValue {
  open: boolean;
  setOpen: (open: boolean) => void;
  state: "expanded" | "collapsed";
  isMobile: boolean;
  openMobile: boolean;
  setOpenMobile: (open: boolean) => void;
  toggleSidebar: () => void;
}

const SidebarContext = React.createContext<SidebarContextValue | null>(null);

export function useSidebar(): SidebarContextValue {
  const ctx = React.useContext(SidebarContext);
  if (!ctx) throw new Error("useSidebar precisa estar dentro de SidebarProvider");
  return ctx;
}

export function useSidebarOptional(): SidebarContextValue | null {
  return React.useContext(SidebarContext);
}

/** Superfície de renderização das primitivas (nav id / foco distinto). */
const SidebarSurfaceContext = React.createContext<"desktop" | "mobile">("desktop");
export function useSidebarSurface(): "desktop" | "mobile" {
  return React.useContext(SidebarSurfaceContext);
}

export interface SidebarProviderProps {
  children: React.ReactNode;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
  style?: React.CSSProperties;
  dataDock?: "presente" | "ausente";
}

export function SidebarProvider({
  children,
  open: openProp,
  defaultOpen = true,
  onOpenChange,
  className,
  style,
  dataDock,
}: SidebarProviderProps) {
  const [openInternal, setOpenInternal] = React.useState(defaultOpen);
  const open = openProp ?? openInternal;
  const [openMobile, setOpenMobile] = React.useState(false);
  const isMobile = useIsMobile();

  const setOpen = React.useCallback(
    (next: boolean) => {
      if (openProp === undefined) setOpenInternal(next);
      onOpenChange?.(next);
    },
    [openProp, onOpenChange],
  );

  const toggleSidebar = React.useCallback(() => {
    if (isMobile) {
      setOpenMobile((v) => !v);
      return;
    }
    setOpen(!open);
  }, [isMobile, open, setOpen]);

  // Fechar a gaveta (X, Esc, scrim ou link) devolve o foco ao gatilho móvel.
  const wasOpenMobile = React.useRef(false);
  React.useEffect(() => {
    if (wasOpenMobile.current && !openMobile && isMobile) {
      document
        .querySelector<HTMLButtonElement>('button[aria-label="Abrir navegação"]')
        ?.focus();
    }
    wasOpenMobile.current = openMobile;
  }, [openMobile, isMobile]);

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "b") {
        event.preventDefault();
        if (isMobile) return;
        setOpen(!open);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isMobile, open, setOpen]);

  const value = React.useMemo<SidebarContextValue>(
    () => ({
      open,
      setOpen,
      state: open ? "expanded" : "collapsed",
      isMobile,
      openMobile,
      setOpenMobile,
      toggleSidebar,
    }),
    [open, setOpen, isMobile, openMobile, toggleSidebar],
  );

  return (
    <SidebarContext.Provider value={value}>
      <TooltipProvider delayDuration={300}>
        <div
          data-slot="sidebar-wrapper"
          data-dock={dataDock}
          className={cn(
            "group/sidebar-wrapper flex h-dvh min-h-0 w-full overflow-hidden bg-background",
            className,
          )}
          style={
            {
              "--sidebar-width": SIDEBAR_WIDTH,
              "--sidebar-width-icon": SIDEBAR_WIDTH_ICON,
              "--sidebar-width-mobile": SIDEBAR_WIDTH_MOBILE,
              ...style,
            } as React.CSSProperties
          }
        >
          {children}
        </div>
      </TooltipProvider>
    </SidebarContext.Provider>
  );
}

export interface SidebarProps extends React.HTMLAttributes<HTMLElement> {
  mobileTitle?: string;
  /** Classes extras só da barra desktop (ex.: sticky h-dvh shrink-0). */
  desktopClassName?: string;
}

export const Sidebar = React.forwardRef<HTMLElement, SidebarProps>(
  ({ className, children, mobileTitle, desktopClassName, ...props }, ref) => {
    const { state, openMobile, setOpenMobile, isMobile } = useSidebar();
    const title = mobileTitle ?? "Navegação principal";

    if (isMobile) {
      return (
        <DialogPrimitive.Root open={openMobile} onOpenChange={setOpenMobile}>
          <DialogPrimitive.Portal>
            <DialogPrimitive.Overlay
              data-slot="sidebar-overlay"
              className="fixed inset-0 z-50 bg-black/45 data-[state=closed]:animate-out data-[state=open]:animate-in data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 motion-reduce:animate-none"
            />
            <DialogPrimitive.Content
              data-slot="sidebar"
              data-mobile="true"
              data-state={openMobile ? "expanded" : "collapsed"}
              aria-describedby={undefined}
              className={cn(
                "fixed inset-y-0 left-0 z-50 flex h-dvh w-[min(20rem,calc(100vw-2rem))] max-w-[calc(100vw-2rem)] flex-col gap-0 border-r border-sidebar-border bg-sidebar p-0 text-sidebar-foreground shadow-lg outline-hidden motion-reduce:animate-none data-[state=closed]:animate-out data-[state=open]:animate-in data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left",
                className,
              )}
            >
              <DialogPrimitive.Title className="sr-only">{title}</DialogPrimitive.Title>
              <SidebarSurfaceContext.Provider value="mobile">
                {children}
              </SidebarSurfaceContext.Provider>
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
      );
    }

    return (
      <aside
        ref={ref}
        data-slot="sidebar"
        data-state={state}
        data-collapsible={state === "collapsed" ? "icon" : ""}
        className={cn(
          "group peer sticky top-0 z-30 hidden h-dvh shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground transition-[width] duration-200 ease-out motion-reduce:transition-none lg:flex print:hidden",
          state === "collapsed" ? "w-14 min-w-14" : "w-[248px] min-w-[248px]",
          desktopClassName,
          className,
        )}
        {...props}
      >
        <SidebarSurfaceContext.Provider value="desktop">{children}</SidebarSurfaceContext.Provider>
      </aside>
    );
  },
);
Sidebar.displayName = "Sidebar";

export function SidebarHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="sidebar-header"
      className={cn(
        "flex h-14 shrink-0 items-center border-b border-sidebar-divider pl-3.5 pr-2.5",
        className,
      )}
      {...props}
    />
  );
}

export function SidebarContent({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="sidebar-content"
      className={cn("flex min-h-0 flex-1 flex-col overflow-hidden p-0", className)}
      {...props}
    />
  );
}

export function SidebarFooter({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="sidebar-footer"
      className={cn(
        "flex shrink-0 flex-col border-t border-sidebar-divider p-2 pt-1.5 pb-2",
        className,
      )}
      {...props}
    />
  );
}

export function SidebarGroup({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="sidebar-group"
      className={cn("relative flex w-full min-w-0 flex-col p-0", className)}
      {...props}
    />
  );
}

export const SidebarGroupLabel = React.forwardRef<
  HTMLElement,
  React.HTMLAttributes<HTMLElement> & { asChild?: boolean }
>(({ className, asChild = false, children, ...props }, ref) => {
  const Comp = asChild ? Slot : "div";
  return (
    <Comp
      ref={ref as never}
      data-slot="sidebar-group-label"
      className={cn(
        "mb-0.5 flex h-[18px] items-center gap-2 px-3 text-[12px] leading-4 font-[650] tracking-[0.08em] text-sidebar-label uppercase",
        className,
      )}
      {...props}
    >
      {children}
    </Comp>
  );
});
SidebarGroupLabel.displayName = "SidebarGroupLabel";

export function SidebarGroupContent({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div data-slot="sidebar-group-content" className={cn("w-full", className)} {...props} />;
}

export function SidebarMenu({
  className,
  ...props
}: React.HTMLAttributes<HTMLUListElement>) {
  return (
    <ul
      data-slot="sidebar-menu"
      className={cn("flex w-full min-w-0 flex-col gap-0.5", className)}
      {...props}
    />
  );
}

export function SidebarMenuItem({
  className,
  ...props
}: React.LiHTMLAttributes<HTMLLIElement>) {
  return <li data-slot="sidebar-menu-item" className={cn("relative", className)} {...props} />;
}

export interface SidebarMenuButtonProps extends React.HTMLAttributes<HTMLElement> {
  asChild?: boolean;
  isActive?: boolean;
  tooltip?: string;
}

export const SidebarMenuButton = React.forwardRef<HTMLElement, SidebarMenuButtonProps>(
  ({ asChild = false, isActive = false, tooltip, className, children, ...props }, ref) => {
    const { isMobile, state } = useSidebar();
    const collapsed = !isMobile && state === "collapsed";
    const Comp = asChild ? Slot : "button";
    const button = (
      <Comp
        ref={ref as never}
        data-slot="sidebar-menu-button"
        data-active={isActive ? "true" : "false"}
        data-collapsed={collapsed ? "true" : "false"}
        className={cn(
          "group/menu-button relative flex items-center gap-3 rounded-[10px] px-3 text-left text-sm leading-5 font-medium transition-colors duration-[120ms] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--sidebar-ring)] [&_svg]:shrink-0",
          collapsed
            ? "h-9 w-9 justify-center rounded-lg p-0 lg:h-9 lg:w-9"
            : "h-11 w-full lg:h-[30px] lg:rounded-lg lg:px-2.5 lg:pl-3",
          isActive
            ? "bg-sidebar-active font-semibold text-sidebar-active-foreground before:absolute before:top-1/2 before:left-1 before:h-4 before:w-[3px] before:-translate-y-1/2 before:rounded-full before:bg-sidebar-primary [&_svg]:text-sidebar-active-foreground"
            : "text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground active:bg-sidebar-active [&_svg]:text-sidebar-icon hover:[&_svg]:text-sidebar-accent-foreground",
          className,
        )}
        {...props}
      >
        {children}
      </Comp>
    );

    if (!collapsed || !tooltip) return button;
    return (
      <Tooltip delayDuration={300}>
        <TooltipTrigger asChild>{button}</TooltipTrigger>
        <TooltipContent
          side="right"
          sideOffset={10}
          className="rounded-lg border border-border bg-popover px-2.5 py-1.5 text-[12px] leading-4 font-semibold text-popover-foreground shadow-md"
        >
          {tooltip}
        </TooltipContent>
      </Tooltip>
    );
  },
);
SidebarMenuButton.displayName = "SidebarMenuButton";

export interface SidebarTriggerProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  mobile?: boolean;
  placement?: "header" | "rail";
}

export const SidebarTrigger = React.forwardRef<HTMLButtonElement, SidebarTriggerProps>(
  ({ mobile = false, placement = "header", className, onClick, ...props }, ref) => {
    const { open, openMobile, setOpenMobile, toggleSidebar } = useSidebar();
    const t = useT();

    if (mobile) {
      return (
        <button
          ref={ref}
          type="button"
          aria-label={t("Abrir navegação")}
          aria-haspopup="dialog"
          aria-expanded={openMobile}
          aria-controls="sidebar-nav-mobile"
          onClick={(e) => {
            onClick?.(e);
            setOpenMobile(true);
          }}
          className={cn(
            "inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent-soft hover:text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--sidebar-ring)] lg:hidden",
            className,
          )}
          {...props}
        >
          <List size={22} aria-hidden />
        </button>
      );
    }

    const label = open ? t("Recolher menu") : t("Expandir menu");
    const Icon = open ? CaretDoubleLeft : CaretDoubleRight;
    return (
      <button
        ref={ref}
        type="button"
        aria-label={label}
        aria-controls="sidebar-nav-desktop"
        aria-expanded={open}
        aria-keyshortcuts="Meta+B Control+B"
        title={`${label} (⌘B / Ctrl+B)`}
        onClick={(e) => {
          onClick?.(e);
          toggleSidebar();
        }}
        className={cn(
          "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-sidebar-icon transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--sidebar-ring)]",
          placement === "rail" && "mx-auto",
          className,
        )}
        {...props}
      >
        <Icon size={16} aria-hidden />
      </button>
    );
  },
);
SidebarTrigger.displayName = "SidebarTrigger";

export interface SidebarRailProps {
  label: string;
  title?: string;
  onClick?: () => void;
  className?: string;
}

export function SidebarRail({ label, title, onClick, className }: SidebarRailProps) {
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={label}
      title={title ?? label}
      onClick={onClick}
      data-slot="sidebar-rail"
      className={cn(
        "absolute inset-y-0 -right-2 z-20 hidden w-4 cursor-w-resize rounded-none border-0 bg-transparent p-0 lg:block",
        className,
      )}
    />
  );
}

export function SidebarInset({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="sidebar-inset"
      className={cn("flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden", className)}
      {...props}
    />
  );
}
