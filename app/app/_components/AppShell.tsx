"use client";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { Sidebar } from "@/components/shell/Sidebar";
import { SidebarProvider } from "@/components/ui/sidebar";
import { setSidebarCollapsed } from "@/app/actions/shell/setSidebarCollapsed";
import { DockPresenceProvider } from "@/components/shell/DockPresence";
import { MobileDock, dockPresente } from "@/components/shell/MobileDock";
import { TopBar } from "@/components/shell/TopBar";
import { AssistentePainel } from "@/components/assistente/AssistentePainel";
import { AssistenteProvider } from "@/components/assistente/AssistenteProvider";
import { useT } from "@/hooks/i18n/useT";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { useInboundMessageAlerts } from "@/hooks/notifications/useInboundMessageAlerts";
import { useCrmAlerts } from "@/hooks/notifications/useCrmAlerts";
import { useNotifyOpenFromServiceWorker } from "@/lib/notifications/notify_open";
import { SignOut } from "@/lib/ui/icons";

interface AppShellProps {
  sidebarCollapsed: boolean;
  /**
   * Login de entregador (0292): a casca vira só o conteúdo, em tela cheia.
   * Sem menu, sem topbar, sem dock — o entregador não tem o que navegar; ele
   * abre a rota e dirige. O acesso continua sendo o role; isto esconde tela.
   */
  motorista?: boolean;
  children: ReactNode;
}

export function AppShell({ sidebarCollapsed, motorista = false, children }: AppShellProps) {
  useInboundMessageAlerts();
  useCrmAlerts();
  useNotifyOpenFromServiceWorker();
  const t = useT();
  const caminho = usePathname();
  const { user, activeOrg } = useAuth();
  // A MESMA regra do `MobileDock`, para as barras fixas que compõem com ele.
  const comDock = dockPresente(
    user.is_platform_admin,
    activeOrg?.role ?? null,
    caminho ?? "",
  );
  // Estado controlado do sidebar desktop; o cookie via server action persiste
  // em paralelo, sem revalidar a árvore (a gaveta mobile não chama isto).
  const [collapsed, setCollapsed] = useState(sidebarCollapsed);
  useEffect(() => setCollapsed(sidebarCollapsed), [sidebarCollapsed]);
  const mudarSidebarAberta = useCallback((aberta: boolean) => {
    // `aberta` é o estado NOVO vindo do SidebarProvider; o cookie guarda o
    // estado final (1 = recolhido, 0 = expandido), no mesmo sentido do SSR.
    const recolhido = !aberta;
    setCollapsed(recolhido);
    void setSidebarCollapsed(recolhido);
  }, []);

  if (motorista) {
    // A CABINE (`/app/expedicao/[id]/motorista`) NÃO tem barra: o mapa vai de
    // borda a borda, como num app de navegação, e o que precisa de toque
    // (placar, recentralizar, sair) flutua por cima dele. Fora da cabine — a
    // lista de cargas — a barra sólida continua, porque ali há o que ler.
    const naCabine = /^\/app\/expedicao\/[^/]+\/motorista/.test(caminho ?? "");

    return (
      <AssistenteProvider>
        <div className="relative flex h-dvh w-full flex-col overflow-hidden bg-background">
          <main
            id="conteudo"
            className={
              naCabine
                ? "relative min-h-0 flex-1 overflow-hidden"
                : "relative min-h-0 flex-1 overflow-auto"
            }
          >
            {children}
          </main>
          {/*
            Na cabine, sair continua a um toque: um botão redondo translúcido
            no canto, sobre o mapa. Sessão sem saída é armadilha — e é a única
            coisa da casca antiga que o entregador realmente usava.
          */}
          {!naCabine && (
            <form action="/api/auth/signout" method="post" className="absolute top-3 right-3 z-30">
              <button
                type="submit"
                aria-label={t("Sair")}
                title={t("Sair")}
                className="inline-flex h-12 min-h-12 min-w-12 items-center justify-center gap-1.5 rounded-full border border-border/70 bg-background/95 px-3 text-[14px] font-semibold text-text shadow-md backdrop-blur transition hover:text-text active:scale-95"
              >
                <SignOut size={18} aria-hidden />
                <span>{t("Sair")}</span>
              </button>
            </form>
          )}
        </div>
      </AssistenteProvider>
    );
  }
  return (
    <DockPresenceProvider presente={comDock}>
    <AssistenteProvider>
      <SidebarProvider
        open={!collapsed}
        onOpenChange={mudarSidebarAberta}
        dataDock={comDock ? "presente" : "ausente"}
      >
        {/* Primeiro alvo do Tab. A casca tem TopBar + Sidebar antes do conteúdo, e
          sem este atalho quem navega por teclado atravessa a navegação inteira
          em TODA tela. `focus:not-sr-only` o revela só quando recebe foco. */}
        <a
          href="#conteudo"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:border focus:bg-background focus:px-3 focus:py-2 focus:text-sm focus:shadow-md"
        >
          {t("Pular para o conteúdo")}
        </a>
        {/* Sidebar desktop (>=1024px) e Sheet embutida (<1024px). */}
        <Sidebar />
        {/*
        `min-w-0` é o que permite a coluna de conteúdo ENCOLHER. Um flex item
        nasce com `min-width: auto`, ou seja, nunca fica menor que o conteúdo —
        então qualquer bloco largo (uma fila de abas, uma tabela) empurrava a
        PÁGINA INTEIRA para o lado em vez de rolar dentro da própria caixa, e o
        conteúdo sumia sem nada indicando que existia.

        Medido em 390x844 no detalhe do agente, que tem seis abas: a página
        estourava 476px na horizontal; com esta classe, 212px — o que sobra é o
        cabeçalho, presente também em telas que não têm abas (a lista de agentes
        estoura 236px). Isolado ancestral por ancestral: é este o que decide.
      */}
        {/*
        Sem `md:ml-*`: a barra voltou a ocupar lugar na linha (ver o comentário
        em `Sidebar.tsx`), então o que sobra para esta coluna é exatamente o que
        ela não usou. A margem existia para compensar uma barra `fixed`, e era a
        SEGUNDA medida da mesma coisa — a que discordava e deixava a barra por
        cima da lista.
      */}
        {/*
        `min-h-0` nos dois níveis é o que deixa o `overflow` do `main`
        engatar: item de flex nasce com `min-height: auto` e nunca encolhe
        abaixo do conteúdo — sem isso a coluna estourava o viewport de novo
        e a rolagem voltava para o body (o defeito original por outro caminho).
      */}
        <div className="flex h-dvh min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <TopBar />
          {/* `pb-24 lg:pb-6`: o dock mobile é fixo e cobriria o fim do conteúdo.
            A trilha de navegação NÃO mora mais aqui: ela subiu para a TopBar
            (`components/shell/TopBar.tsx`), que era onde havia espaço vazio e
            é o lugar em que "onde estou" se lê junto de "para onde vou". Com
            isso o `main` perdeu a faixa fixa de ~28px que a trilha reservava em
            toda página de dois níveis ou mais. `id`/`tabIndex` existem para o
            atalho "Pular para o conteúdo" conseguir mover o FOCO, não só a
            rolagem; `focus:outline-hidden` evita o anel no contêiner inteiro
            depois do salto. */}
          {/*
            `relative` ancora os filhos `position: absolute` dentro do `main`.
            Sem ancestral posicionado, um texto `sr-only` (position:absolute)
            usa o bloco inicial como referência: fica no fundo do conteúdo
            rolável, mas escapa do `overflow-auto` do `main` e estica o
            documento (medido na tela do cliente em 15/12/2026: 900 → 1503px
            em 1440x900 e 844 → 1884px em 390x844; a página rolava para além
            da casca e o menu saía da tela). Aqui ele fica contido no `main`.
          */}
          <main
            id="conteudo"
            tabIndex={-1}
            className="relative flex min-h-0 flex-1 flex-col overflow-auto p-6 pb-24 focus:outline-hidden lg:pb-6"
          >
            <div className="min-h-0 flex-1">{children}</div>
          </main>
        </div>
        <MobileDock />
        {/* Assistente: o gatilho mora na TopBar; este é o painel que ele abre —
          aba de altura cheia à direita, abaixo da barra. Só na área logada. */}
        <AssistentePainel />
      </SidebarProvider>
    </AssistenteProvider>
    </DockPresenceProvider>
  );
}
