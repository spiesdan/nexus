"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useT } from "@/hooks/i18n/useT";
import { Plus } from "@/lib/ui/icons";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { ROLE_RANK, type Role } from "@/lib/auth/types";
import { hrefParaAtivo, searchable, type NavDestination } from "@/lib/navigation/registry";
import { cn } from "@/lib/utils";

/**
 * AS QUATRO PORTAS DO CELULAR — a ordem é do dono.
 *
 * Indicadores, Pedidos, Expedição e Inbox, nessa ordem. O `+` central de criar
 * pedido fica entre as duas duplas, então a leitura visual é Indicadores,
 * Pedidos, [+], Expedição, Inbox. Clientes, Produtos, Radar e Inteligência
 * continuam na gaveta (`MobileSidebar`), que carrega o sidebar inteiro.
 */
const DESTINOS = ["/app/indicadores", "/app/pedidos", "/app/expedicao", "/app/inbox"];

/** O registry chama a tela de "Painel de Indicadores"; no dock ela é curta. */
const ROTULOS_DO_DOCK: Record<string, string> = { "/app/indicadores": "Indicadores" };

export function rotuloDoDock(destino: NavDestination): string {
  return ROTULOS_DO_DOCK[destino.href] ?? destino.label;
}
const NOVO_PEDIDO = { href: "/app/pedidos/novo", minRole: "agent" } as const;

/**
 * Dock inferior mobile (padrão command-dock): 4 destinos + ação central de
 * criar pedido. Só `<lg` — de lg para cima o sidebar continua valendo.
 * Destinos filtrados por papel (mesma regra do sidebar, sem lista paralela).
 */
// Telas que já possuem barra inferior própria no mobile: o dock sumiria
// com ela (pedidos/novo tem a barra de revisão). Exceção documentada,
// não precedente — nova barra fixa mobile deve compor com o dock, não
// escondê-lo.
const SEM_DOCK = ["/app/pedidos/novo"];

/** Destinos que este papel vê no dock — a mesma filtragem do sidebar. */
export function destinosDoDock(
  admin: boolean,
  role: Role | null,
  expedicaoHref?: string,
): NavDestination[] {
  return DESTINOS.map((href) =>
    searchable(admin, role, expedicaoHref).find((d) => hrefParaAtivo(d.href) === href),
  ).filter((d): d is NavDestination => d !== undefined);
}

/**
 * O DOCK APARECE NESTA TELA? — a regra em um lugar só.
 *
 * `MobileDock` renderiza por ela e o `AppShell` publica a resposta para as
 * barras fixas que compõem com o dock (`DockPresence`). Duas cópias da mesma
 * condição é como uma barra acaba 57 px acima do rodapé quando o dock devolve
 * `null`.
 */
export function dockPresente(admin: boolean, role: Role | null, pathname: string): boolean {
  if (SEM_DOCK.some((rota) => pathname === rota || pathname.startsWith(rota + "/"))) {
    return false;
  }
  return destinosDoDock(admin, role).length > 0;
}

export function MobileDock() {
  const t = useT();
  const pathname = usePathname();
  const { user, activeOrg, expedicaoHref } = useAuth();
  const role = activeOrg?.role ?? null;
  const admin = user.is_platform_admin;

  if (!dockPresente(admin, role, pathname)) return null;

  const itens = destinosDoDock(admin, role, expedicaoHref);
  const podeCriarPedido = role !== null && ROLE_RANK[role] >= ROLE_RANK[NOVO_PEDIDO.minRole];

  return (
    // Landmark PRÓPRIO ("Navegação rápida"), não "Navegação principal": dois
    // `nav` com o mesmo rótulo são indistinguíveis para leitor de tela — e o
    // e2e `navegacao` conta o principal por esse rótulo no mobile, onde SÓ o
    // dock está visível. Renomear aqui é o conserto; excluir o dock do teste
    // seria esconder o sintoma.
    <nav
      aria-label={t("Navegação rápida")}
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      <div className="flex items-stretch justify-around px-2 py-1.5">
        {itens.slice(0, 2).map((d) => (
          <ItemDock key={d.href} destino={d} pathname={pathname} t={t} />
        ))}
        {podeCriarPedido && (
          <Link
            href={NOVO_PEDIDO.href}
            prefetch={false}
            aria-label={t("Criar pedido")}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent text-accent-foreground shadow-xs transition-transform active:scale-95"
          >
            <Plus size={20} weight="bold" aria-hidden />
          </Link>
        )}
        {itens.slice(2).map((d) => (
          <ItemDock key={d.href} destino={d} pathname={pathname} t={t} />
        ))}
      </div>
    </nav>
  );
}

/**
 * `/app` é prefixo de TODO caminho do tenant: no dock, a home só pode ficar
 * ativa na igualdade exata, senão Indicadores acende em Pedidos, Clientes e
 * em qualquer outra tela. A mesma regra que o Sidebar usa para a raiz.
 */
export function dockAtivo(href: string, pathname: string): boolean {
  if (href === "/app") return pathname === "/app";
  return pathname === href || pathname.startsWith(href + "/");
}

function ItemDock({
  destino,
  pathname,
  t,
}: {
  destino: NavDestination;
  pathname: string;
  t: (texto: string) => string;
}) {
  const ativo = dockAtivo(hrefParaAtivo(destino.href), pathname);
  const Icon = destino.icon;
  return (
    <Link
      href={destino.href}
      prefetch={false}
      aria-current={ativo ? "page" : undefined}
      className={cn(
        "flex min-h-[44px] min-w-[56px] flex-col items-center justify-center gap-0.5 rounded-lg px-2",
        ativo ? "text-accent-ink" : "text-muted-foreground",
      )}
    >
      <Icon size={20} weight={ativo ? "fill" : "regular"} aria-hidden />
      <span className="max-w-full truncate text-[12px] font-medium">{t(rotuloDoDock(destino))}</span>
    </Link>
  );
}
