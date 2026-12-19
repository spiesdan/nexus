"use client";
import Link from "next/link";
import { useT } from "@/hooks/i18n/useT";
import { usePathname } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { ArrowRight, CaretDoubleLeft, CaretDoubleRight, Gear } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";
import { toggleSidebar } from "@/app/actions/shell/toggleSidebar";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { ConnectionHealthDot } from "@/components/connections/ConnectionHealthDot";
import { VersionFooter } from "@/components/shell/VersionFooter";
import { useMarcaDaInstalacao } from "@/lib/branding/contexto";
import { GRUPO_NO_RODAPE, NAV_GROUPS, sidebarGroups } from "@/lib/navigation/registry";

interface SidebarContentProps {
  collapsed: boolean;
  showCollapseControl?: boolean;
  onNavigate?: () => void;
  /** O clique do controle de recolher: vem do `Sidebar`, que é quem guarda o estado. */
  onToggle?: () => void;
}

/**
 * Navegação principal, agrupada por objetivo.
 *
 * Não decide nada: `sidebarGroups()` (lib/navigation/registry.ts) resolve quais
 * grupos e destinos este papel vê, e este componente desenha. Antes, a lista de
 * itens e sete `usePermission()` viviam aqui — e divergiam do hub de
 * Configurações e das abas de IA, que mantinham suas próprias listas.
 */
export function SidebarContent({
  collapsed,
  showCollapseControl = true,
  onNavigate,
  onToggle,
}: SidebarContentProps) {
  // A barra lateral aparece em TODA tela — traduzi-la aqui é o que faz a
  // escolha de idioma virar algo visível no primeiro clique.
  const t = useT();
  const pathname = usePathname();
  const [isPending, startTransition] = useTransition();
  const { user, activeOrg } = useAuth();
  const todos = sidebarGroups(user.is_platform_admin, activeOrg?.role ?? null);
  // Configurações sai da área que rola e vai para o rodapé fixo: medido em
  // 1280x768, ele caía fora da dobra mesmo em telas de 1080px.
  const grupos = todos.filter((g) => g.group.id !== GRUPO_NO_RODAPE);
  const rodape = NAV_GROUPS.find((g) => g.id === GRUPO_NO_RODAPE)?.hub;

  const brand = useMarcaDaInstalacao();
  /**
   * O CONSUMIDOR do nome por organização.
   *
   * Sem ele, `settings.branding.app_name` seria campo decorativo: medido, o nome
   * da org não aparece em lugar nenhum da casca para o cliente típico de um
   * revendedor — o único leitor é o `TenantSwitcher`, e ele devolve `null` com
   * uma organização só.
   *
   * A marca da INSTALAÇÃO continua embaixo: a organização que não definiu nome
   * vê exatamente o que via antes. O que mudou é POR ONDE ela chega — era
   * `branding()`, que no navegador lê `window.__PUBLIC_ENV__` e no servidor lê
   * `process.env`, e essas duas fontes passaram a divergir quando o layout raiz
   * começou a injetar a marca do BANCO. Divergência entre SSR e cliente aqui não
   * é detalhe: com logo no banco e `APP_LOGO_URL` vazio, o servidor desenhava o
   * `<span>` de baixo e o cliente desenhava o `<img>` — React #418 em toda tela.
   * Hoje a marca vem por PROP do servidor (`useMarcaDaInstalacao`), pela mesma
   * rota de `activeOrg`, e os dois lados leem o mesmo objeto por construção.
   */
  const nome = activeOrg?.marca?.nome ?? brand.name;
  /**
   * O mesmo desenho para o LOGO — e é este par de linhas que fecha o caminho do
   * `logo_url` gravado até a tela.
   *
   * `||` e não `??`: vazio é AUSÊNCIA de logo, não "logo em branco". É a regra
   * que `resolveBranding` e `primeiroDefinido` já aplicam nas camadas de baixo, e
   * com `??` um `""` vindo de cima apagaria o logo do revendedor em vez de
   * descer para ele — que é o contrário do que a precedência por campo promete.
   */
  const logo = activeOrg?.marca?.logoUrl || brand.logoUrl;

  return (
    <>
      <div className={cn("flex h-16 items-center justify-center border-b px-4")}>
        {/*
          O logo é a PORTA do Dashboard (/app) — a Home de quem entra no app.
          Antes ele não era link nenhum e o Dashboard, quando existisse, não teria
          como ser alcançado pela navegação: só digitando a URL. Com a §19 o
          Dashboard também é item de sidebar (primeiro do grupo VISÃO GERAL);
          o logo continua apontando para cá porque marca e home são a mesma
          porta — e isto NÃO conta na dobra, que se mede na área rolável.
        */}
        <Link
          href="/app"
          prefetch={false}
          title={nome}
          onClick={onNavigate}
          className="flex items-center justify-center"
        >
          {logo && !collapsed ? (
            // <img> em vez de next/image de propósito: a URL vem de quem hospeda
            // (banco ou .env), e next/image exige allowlist de domínios fechada em
            // build — a imagem pré-buildada rejeitaria o domínio do self-hoster.
            // Altura fixa e largura livre porque a arte enviada tem proporção
            // desconhecida; forçar as duas distorceria o logo de quem configurou.
            // A altura é `h-10` (40px) desde 2026-10-05: a `h-7` deixava a marca
            // pequena demais na barra de 4rem, e o dono da instalação lia o
            // próprio nome como se fosse o logotipo. `mx-auto` centraliza o
            // desenho quando a arte é mais estreita que a barra.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={logo}
              alt={nome}
              className="mx-auto h-10 w-auto max-w-[13rem] object-contain"
            />
          ) : (
            <span className={cn("font-medium tracking-tight", collapsed && "sr-only")}>{nome}</span>
          )}
          {collapsed && (
            <span
              aria-hidden
              className="flex h-10 w-10 items-center justify-center rounded-full bg-accent text-sm font-medium text-accent-foreground"
            >
              {/* Spread e não `[0]`: nome começando com emoji ou acento composto
                  quebraria no meio do code point. Mesma regra de `resolveBranding`
                  — a inicial precisa acompanhar o nome que a barra mostra, senão
                  recolher o menu troca a marca. Círculo no accent (não na lavanda
                  crua) para seguir a marca do revendedor e passar no piso. */}
              {[...nome][0]?.toUpperCase() ?? brand.initial}
            </span>
          )}
        </Link>
      </div>
      {/*
        A DENSIDADE É MEDIDA, NÃO ESTÉTICA.

        O e2e `navegacao.spec.ts` exige que o menu inteiro caiba em 1280×900 sem
        rolar — porque um grupo abaixo da dobra é indistinguível de um grupo que
        não existe. Com 18 links a margem era de ~4px: a tela nova de Produtos
        estourou a dobra por uma linha, e reprovou no CI.

        `py-1.5` → `py-1` (linha de 32px para 28px) e o intervalo entre grupos de
        12px para 8px devolvem ~90px — folga para o próximo item, em vez de
        deixar a próxima tela nova repetir esta corrida.

        ⚠️ Isto é remendo de densidade, não conserto estrutural. O menu vai
        estourar de novo: a saída existente é o HUB (o grupo IA já a usa — nove
        das treze telas dele moram atrás do "Ver tudo em IA"), e o CRM ainda não
        tem um. Quando o quinto destino de CRM aparecer, é hub que se cria, não
        mais 4px que se raspa.

        2026-09-23, segunda rodada do mesmo remendo: o menu chegou a 20 links e
        o "Análise" caiu da dobra de novo — dívida pré-existente da main, que
        nunca teve este job verde. A LINHA continua intocável (`py-1`, 28px);
        o que encolheu desta vez foi o AR (gaps e respiro de título, ~74px):
        entre grupos 8px→4px, título pt-2→pt-1, entre linhas 4px→2px. O hub do
        CRM continua sendo a saída estrutural; isto aqui compra a dobra até lá.
      */}
      <nav className="flex-1 space-y-1 overflow-y-auto p-2" aria-label={t("Navegação principal")}>
        {grupos.map(({ group, items }) => {
          const tituloId = `nav-grupo-${group.id}`;
          return (
            <div key={group.id} className="space-y-1">
              {/* Colapsado, o sidebar tem 64px: seis rótulos ali seriam ilegíveis.
                  Vira um filete separador, que preserva o agrupamento sem texto. */}
              {collapsed ? (
                <div aria-hidden className="mx-2 border-t first:hidden" />
              ) : (
                <h2
                  id={tituloId}
                  // Piso de 12 px (D1-14): o título cresceu de 10 para 12 px; o
                  // respiro e a entrelinha acompanham para o menu inteiro caber
                  // em 900 px sem rolar (e2e navegacao.spec.ts).
                  className="px-3 pt-0.5 text-[12px] leading-tight font-semibold tracking-[0.14em] text-muted-foreground uppercase"
                >
                  {t(group.label)}
                </h2>
              )}
              <ul
                aria-labelledby={collapsed ? undefined : tituloId}
                aria-label={collapsed ? t(group.label) : undefined}
                className="space-y-0.5"
              >
                {items.map((item) => {
                  // "/app" (o Dashboard, §19) é prefixo de TODO caminho do
                  // tenant: sem a igualdade exata, ele ficaria `aria-current`
                  // em todas as telas. Os demais hrefs são rota fechada — o
                  // prefixo cobre só as subrotas legítimas (/app/pedidos/123).
                  const isActive =
                    item.href === "/app"
                      ? pathname === item.href
                      : pathname === item.href || pathname.startsWith(item.href + "/");
                  const Icon = item.icon;
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        prefetch={false}
                        title={collapsed ? t(item.label) : undefined}
                        aria-current={isActive ? "page" : undefined}
                        onClick={onNavigate}
                        className={cn(
                          // Pill nos links (assinatura Visitors); a altura da
                          // linha não muda — o e2e `navegacao.spec.ts` exige o
                          // menu inteiro em 900px sem scroll.
                          //
                          // ATIVO (PROMPT V4 §11): background sutil + highlight
                          // discreto, SEM bloco colorido. Antes era `bg-accent
                          // text-accent-foreground` — lavanda sólida, que é a
                          // mesma cor da ação/do botão primário; num nav, item
                          // ativo não merece a cor da ação. O filete esquerdo
                          // (highlight) nomeia o item sem pintar o grupo.
                          "row-hover interactive relative flex items-center gap-3 rounded-lg px-3 py-1 text-sm font-medium",
                          isActive
                            ? "bg-surface-elevated text-foreground before:absolute before:top-1/2 before:left-0.5 before:h-4 before:w-0.5 before:-translate-y-1/2 before:rounded-full before:bg-accent"
                            : "text-muted-foreground hover:bg-surface-elevated/60 hover:text-foreground",
                          collapsed && "justify-center px-2",
                        )}
                      >
                        <Icon size={18} weight={isActive ? "fill" : "regular"} aria-hidden />
                        {!collapsed && <span className="truncate">{t(item.label)}</span>}
                        {item.healthDot && (
                          <ConnectionHealthDot
                            className={cn(collapsed ? "absolute top-1.5 right-1.5" : "ml-auto")}
                          />
                        )}
                      </Link>
                    </li>
                  );
                })}
                {group.hub && (
                  <li>
                    <Link
                      href={group.hub.href}
                      prefetch={false}
                      title={collapsed ? t(group.hub.label) : undefined}
                      aria-current={pathname === group.hub.href ? "page" : undefined}
                      onClick={onNavigate}
                      className={cn(
                        "row-hover interactive relative flex items-center gap-3 rounded-lg px-3 py-1 text-sm font-medium",
                        pathname === group.hub.href
                          ? "bg-surface-elevated text-foreground before:absolute before:top-1/2 before:left-0.5 before:h-4 before:w-0.5 before:-translate-y-1/2 before:rounded-full before:bg-accent"
                          : "text-muted-foreground hover:bg-surface-elevated/60 hover:text-foreground",
                        collapsed && "justify-center px-2",
                      )}
                    >
                      <ArrowRight size={18} aria-hidden />
                      {!collapsed && <span className="truncate">{t(group.hub.label)}</span>}
                    </Link>
                  </li>
                )}
              </ul>
            </div>
          );
        })}
      </nav>
      <div className="border-t p-2">
        {rodape && (
          <Link
            href={rodape.href}
            prefetch={false}
            title={collapsed ? t(rodape.label) : undefined}
            aria-current={pathname.startsWith(rodape.href) ? "page" : undefined}
            onClick={onNavigate}
            className={cn(
              "row-hover interactive relative mb-1 flex items-center gap-3 rounded-lg px-3 py-1 text-sm font-medium",
              pathname.startsWith(rodape.href)
                ? "bg-surface-elevated text-foreground before:absolute before:top-1/2 before:left-0.5 before:h-4 before:w-0.5 before:-translate-y-1/2 before:rounded-full before:bg-accent"
                : "text-muted-foreground hover:bg-surface-elevated/60 hover:text-foreground",
              collapsed && "justify-center px-2",
            )}
          >
            <Gear size={18} aria-hidden />
            {!collapsed && <span className="truncate">{t(rodape.label)}</span>}
          </Link>
        )}
        <VersionFooter collapsed={collapsed} onNavigate={onNavigate} />
        {showCollapseControl && (
          <button
            type="button"
            onClick={onToggle ?? (() => startTransition(() => toggleSidebar(collapsed)))}
            disabled={isPending}
            className={cn(
              "row-hover interactive flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs text-muted-foreground hover:text-foreground",
              collapsed && "justify-center px-2",
            )}
            aria-label={collapsed ? t("Expandir sidebar") : t("Recolher sidebar")}
          >
            {collapsed ? (
              <CaretDoubleRight size={14} aria-hidden />
            ) : (
              <CaretDoubleLeft size={14} aria-hidden />
            )}
            {!collapsed && <span>{t("Recolher")}</span>}
          </button>
        )}
      </div>
    </>
  );
}

export function Sidebar({ collapsed: inicial }: { collapsed: boolean }) {
  /**
   * O recolher virou ESTADO LOCAL, e a mudança é de propósito.
   *
   * Antes, o clique chamava `toggleSidebar()` que fazia
   * `revalidatePath("/app", "layout")` — o servidor re-renderizava a casca
   * inteira para o prop `collapsed` mudar de `false` para `true`. Em produção
   * (Supabase cloud a 120ms por roundtrip) isso travava o botão por ~1s para
   * trocar a largura de uma div; o `disabled={isPending}` era esse travamento
   * sendo exibido.
   *
   * Agora o clique alterna aqui na hora, e a ação SERVER só grava o cookie em
   * paralelo (`fire-and-forget`) — `app/app/layout.tsx:150` lê esse cookie no
   * SSR da próxima navegação, então o estado continua consistente entre
   * renderizações sem flash (gate: `marca-sem-divergencia-de-hidratacao`).
   *
   * O `useEffect` abaixo não é enfeite: sem ele, o estado local IGNORARIA o
   * valor do servidor — abrir numa aba anônima/privativa em outro estado, ou
   * alternar noutra aba, deixaria este lado divergente até um F5.
   */
  const [collapsed, setCollapsed] = useState(inicial);
  useEffect(() => setCollapsed(inicial), [inicial]);

  const alternar = () => {
    const proximo = !collapsed;
    setCollapsed(proximo);
    void toggleSidebar(collapsed);
  };

  return (
    <aside
      className={cn(
        // ⚠️ `sticky`, e NUNCA `fixed`.
        //
        // Com `fixed` a barra sai do fluxo: ela não ocupa lugar nenhum na linha,
        // e quem afastava o conteúdo era um `md:ml-16`/`md:ml-60` do lado de lá.
        // Duas medidas para a mesma coisa, em componentes diferentes — e no dia
        // em que discordassem (largura de 60 com margem de 16), a barra passava
        // POR CIMA da lista de conversas, escondendo o começo de cada linha.
        //
        // Foi assim que apareceu numa instalação real: a barra expandida, com as
        // etiquetas legíveis, e a lista atrás dela cortada. Um F5 "consertava",
        // que é a assinatura de servidor e navegador terem pintado estados
        // diferentes — e `AppShell` e `Sidebar` são ambos `"use client"`.
        //
        // `sticky top-0 h-dvh` dá o mesmo efeito visual (a barra não rola com
        // a página) e ela VOLTA a ocupar lugar: sobra para o conteúdo exatamente
        // o que ela não usou, e não há segunda medida para discordar.
        //
        // `shrink-0` porque item de flex encolhe por padrão, e uma barra de 60
        // espremida para caber é o mesmo defeito por outro caminho.
        "sticky top-0 z-30 flex h-dvh shrink-0 flex-col border-r bg-card transition-[width] duration-200",
        collapsed ? "w-16" : "w-60",
      )}
    >
      <SidebarContent collapsed={collapsed} onToggle={alternar} />
    </aside>
  );
}
