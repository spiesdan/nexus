"use client";
import { useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { PlatformModeBanner } from "./PlatformModeBanner";
import { AdminSidebar } from "./AdminSidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { List } from "@/lib/ui/icons";
import { useT } from "@/hooks/i18n/useT";
import { SearchTrigger } from "@/components/shell/SearchTrigger";
import { NotificationCenter } from "@/components/shell/NotificationCenter";
import { UserMenu } from "@/components/shell/UserMenu";

interface AdminShellProps {
  userEmail: string;
  children: ReactNode;
}

/**
 * Shell for /admin/*. Renders the cross-tenant banner (sticky top), platform
 * sidebar, and main content area. Client component (não mais Server) desde
 * que ganhou o drawer de navegação mobile — precisa do estado de
 * aberto/fechado, no mesmo padrão de `app/app/_components/AppShell.tsx`;
 * `children` continua chegando como Server Component normalmente (React
 * permite RSC como `children` de um Client Component sem forçar o subtree
 * inteiro pro cliente).
 *
 * O `TooltipProvider` mora aqui, e não em cada componente, porque o Radix exige
 * um Provider ANCESTRAL de todo `Tooltip`: sem ele o componente lança
 * "`Tooltip` must be used within `TooltipProvider`" no cliente, e o React
 * derruba a árvore inteira — a tela vira a página de erro do Next, não um
 * tooltip quebrado. O dono não recebe pista nenhuma: vê "Algo deu errado" e um
 * ID opaco (`app/error.tsx`), e no servidor não há rastro, porque o erro é do
 * cliente.
 *
 * QUEM É ATINGIDO, medido em vez de suposto: o único consumidor do Tooltip do
 * Radix sem Provider próprio é o `TenantBadge`. Ele é montado em 4 telas —
 * /admin/inbox, /admin/inbox/[conversationId], /admin/lgpd e
 * /admin/lgpd/requests/[id]. Os outros três importadores de
 * `components/ui/tooltip` (CredentialCard, MessageBubble, PlatformAdminsTable)
 * embrulham o seu, por isso nunca quebraram.
 *
 * O que este Provider NÃO conserta, apesar de parecer: /admin/usage e
 * /app/ai/usage. Os gráficos de lá (`UsageCharts`, `UsageChart`) importam um
 * `Tooltip` de nome igual e origem diferente — o do **recharts**, que não usa
 * Provider nenhum. Verificado abrindo /admin/usage com o defeito presente: a
 * tela carrega normalmente. Fica escrito porque o nome colide e o próximo
 * leitor vai procurar um Provider faltando ali e não vai encontrar.
 *
 * A quebra é CONDICIONAL A DADO: os mounts de `TenantBadge` estão atrás de
 * guarda de organização resolvida, então uma instalação sem conversas (ou sem
 * solicitação LGPD) abre as 4 telas normalmente mesmo com o defeito. Quem for
 * reproduzir precisa de pelo menos uma linha com tenant; ver a tela abrir num
 * banco vazio não significa que o defeito não existe.
 *
 * Um Provider na casca cobre as quatro telas de uma vez e faz tela nova nascer
 * funcionando, em vez de repetir o erro a cada tela adicionada — é o padrão
 * recomendado pelo Radix (Provider perto da raiz, compartilhando o delay).
 */
export function AdminShell({ userEmail, children }: AdminShellProps) {
  const t = useT();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  // Mesmo padrão de `app/app/_components/AppShell.tsx`: ajuste de estado
  // durante o render, não em `useEffect` (ver comentário lá).
  const pathname = usePathname();
  const [ultimoPathname, setUltimoPathname] = useState(pathname);
  if (pathname !== ultimoPathname) {
    setUltimoPathname(pathname);
    setMobileNavOpen(false);
  }

  return (
    <TooltipProvider>
      {/*
        Mesmo padrão do `AppShell`: casca travada no viewport com rolagem só
        no `main` — antes a sidebar e o hambúrguer rolavam para cima e sumiam
        nas páginas longas do admin.
      */}
      <div data-admin-shell className="flex h-dvh w-full flex-col overflow-hidden bg-background">
        {/*
          O PRIMEIRO ALVO DO TAB — o admin não tinha.
          
          Medido em 18/11/2026 com o instrumento de foco: no `/admin` o primeiro
          Tab caía em "Sair pra app pessoal", no cabeçalho da sidebar. Quem
          navega por teclado atravessava a navegação inteira antes de chegar ao
          conteúdo, em TODA tela — enquanto `/app` já tinha o atalho desde
          sempre. A casca do admin é outra, e o atalho não veio junto.
        */}
        <a
          href="#conteudo"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:border focus:bg-background focus:px-3 focus:py-2 focus:text-sm focus:shadow-md"
        >
          {t("Pular para o conteúdo")}
        </a>
        <PlatformModeBanner />
        <div className="flex min-h-0 flex-1">
          <AdminSidebar userEmail={userEmail} />
          <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
            <SheetContent side="left" className="w-72 max-w-[85vw] gap-0 p-0 lg:hidden">
              <SheetTitle className="sr-only">{t("Menu de navegação")}</SheetTitle>
              <AdminSidebar userEmail={userEmail} variant="mobile" />
            </SheetContent>
          </Sheet>
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            {/* TopBar do admin (§17): a mesma casa do tenant — hambúrguer
                abaixo de `lg` (onde a sidebar fixa não está no DOM), busca
                (⌘K) no meio, sino da central e menu do usuário à direita.
                Antes era só o hambúrguer num header `lg:hidden`: no desktop
                o admin não tinha porta de busca nem de sair sem voltar pro
                sidebar. */}
            <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between gap-2 border-b bg-background px-3 md:gap-4 md:px-6 print:hidden">
              <div className="flex min-w-0 items-center gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="shrink-0 lg:hidden"
                  onClick={() => setMobileNavOpen(true)}
                  aria-label={t("Abrir menu de navegação")}
                >
                  <List size={20} aria-hidden />
                </Button>
                <span className="truncate text-sm font-semibold tracking-tight">
                  {t("Admin Plataforma")}
                </span>
              </div>
              <div className="flex min-w-0 flex-1 justify-center md:max-w-md">
                <SearchTrigger />
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <NotificationCenter ativo={false} />
                <UserMenu />
              </div>
            </header>
            {/* `overflow-x-hidden` como rede de segurança — mesmo motivo do
                `AppShell` (ver comentário lá): se algo estourar a largura, a
                PÁGINA não rola de lado; quem precisa de scroll horizontal é
                o componente específico, contido nele mesmo. */}
            <main
              id="conteudo"
              className="relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto p-4 sm:p-6"
              // Região rolável precisa ser alcançável por teclado (axe
              // `scrollable-region-focusable`); o skip-link continua levando aqui.
              tabIndex={0}
            >
              {children}
            </main>
          </div>
        </div>
      </div>
    </TooltipProvider>
  );
}
