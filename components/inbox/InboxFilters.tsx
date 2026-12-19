"use client";
import { useT } from "@/hooks/i18n/useT";
import { useEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { channelLabel, useChannelSessions } from "@/hooks/channels/useChannelSessions";
import { canaisDoInbox } from "@/lib/channels/visibilidade";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { useConversationTagVocabulary } from "@/hooks/inbox/useConversationTags";
import { useConversationCounts } from "@/hooks/inbox/useConversationCounts";
import type { Role, VisibilityMode } from "@/lib/auth/types";

export type InboxTab = "unassigned" | "mine" | "all" | "closed" | "ai";

const INBOX_TABS: { value: InboxTab; label: string }[] = [
  { value: "unassigned", label: "Fila" },
  { value: "mine", label: "Minhas" },
  { value: "all", label: "Todas" },
  { value: "closed", label: "Fechadas" },
  // "Automático", não "IA": a palavra deste ator já é contrato em quatro arquivos
  // e no dicionário, e `handoff-por-orcamento.test.ts` usa literalmente "Voltar
  // para a IA" como a sabotagem que deve reprovar. A aba era a última fora do
  // padrão — e ela mudou de significado junto (deixou de filtrar `ai_handling` e
  // passou a perguntar a régua do motor), então o rótulo velho descreveria outra
  // coisa.
  { value: "ai", label: "Automático" },
];

/**
 * Visões visíveis por papel + escopo (G4-02, acceptance 1). 'Todas' fica oculta
 * para `agent` quando visibility_mode ≠ 'all'; viewer/manager/admin sempre veem.
 * É apenas cosmético — a RLS (G4-01) é quem garante o escopo mesmo via ?filter=all.
 */
export function visibleInboxTabs(role: Role, mode: VisibilityMode | undefined): InboxTab[] {
  const hideAll = role === "agent" && mode !== "all";
  return INBOX_TABS.filter((t) => !(t.value === "all" && hideAll)).map((t) => t.value);
}

export interface InboxFiltersValue {
  tab: InboxTab;
  search: string;
  onlyUnread: boolean;
  channel_session_id?: string;
  tag?: string;
}

/**
 * §25 do spec da Venda Automática (decisão D4): filtro AUXILIAR por assunto,
 * por cima das abas que já existem — nenhuma aba nova (o gate
 * `inbox-abas-espelham-o-comando` reprova aba fora do comando). "Humanos" e
 * "IA" do spec vivem na barra de abas (Fila/Minhas/Todas são humanas;
 * "Automático" é a IA); o resto é tag, e estes cinco são os destinos que a
 * Venda Automática promete — curados de propósito, porque o select por
 * vocabulário só aparecia quando a org já tinha tags e nascia VAZIO numa
 * instalação nova. As tags livres da org seguem depois, sem duplicar as
 * curadas.
 */
const ASSUNTOS_CURADOS: readonly { tag: string; label: string }[] = [
  { tag: "venda-automatica", label: "Venda Automática" },
  { tag: "radar", label: "Radar" },
  { tag: "va-interessado", label: "Interessados" },
  { tag: "va-sem-resposta", label: "Sem resposta" },
  { tag: "va-oportunidade", label: "Oportunidades" },
];

interface Props {
  value: InboxFiltersValue;
  onChange: (next: InboxFiltersValue) => void;
}

export function InboxFilters({ value, onChange }: Props) {
  const t = useT();
  const [searchInput, setSearchInput] = useState(value.search);
  const { data: canaisDaOrg } = useChannelSessions({ refetchInterval: 30_000 });
  // 0296: o seletor oferece só os números que este membro enxerga. Mostrar um
  // número bloqueado pela RLS renderia um filtro que devolve sempre zero —
  // pior que não existir, porque parece defeito do inbox.
  const channels = canaisDaOrg ? canaisDoInbox(canaisDaOrg) : undefined;
  const { activeOrg } = useAuth();
  const { data: tagVocabulary } = useConversationTagVocabulary(activeOrg?.orgId ?? null);
  const { data: counts } = useConversationCounts(activeOrg?.orgId ?? null);

  const tabs = activeOrg
    ? visibleInboxTabs(activeOrg.role, activeOrg.visibility_mode)
    : INBOX_TABS.map((t) => t.value);
  const countFor: Partial<Record<InboxTab, number>> = {
    // `fila` é o nome novo; `unassigned` é o alias que a rota versionada mantém.
    // O `??` cobre a janela em que a página ainda lê um cache de react-query
    // gravado antes do deploy — sem ele o badge sumiria por alguns segundos.
    unassigned: counts?.fila ?? counts?.unassigned,
    // A aba do automático ganhou contador junto com o significado: ela deixou de
    // filtrar `ai_handling` (2 conversas) e passou a mostrar o que o robô conduz
    // (47, na instalação onde isto foi medido). Um número que existe na API e não
    // aparece na tela é trabalho feito que ninguém vê.
    ai: counts?.automatico,
    mine: counts?.mine,
    all: counts?.all,
  };
  // Filtrar por um número que saiu da lista (o operador acabou de excluir o
  // canal) deixa o inbox mostrando um subconjunto — às vezes vazio — sem nada na
  // tela dizendo que há filtro. O número some do dropdown junto com o canal, e o
  // alternador inteiro sumiria com ele se sobrasse menos de dois.
  const filtroForaDaLista =
    value.channel_session_id != null &&
    channels != null &&
    !channels.some((c) => c.id === value.channel_session_id);
  // Alternador só aparece com 2+ números — com um só não há o que alternar.
  const showChannelSwitch = (channels?.length ?? 0) >= 2 || filtroForaDaLista;

  // O select de assunto (§25): curados primeiro, vocabulário da org depois.
  const vocabulario = tagVocabulary ?? [];
  const extras = vocabulario.filter((tag) => !ASSUNTOS_CURADOS.some((c) => c.tag === tag));
  // Filtro que aponta para tag que sumiu do vocabulário (a org mudou as tags):
  // o select FICA e nomeia a tag — mesmo espelho do "Número removido" do
  // seletor de canais; sumir levaria junto o único jeito de desligar um
  // filtro que continua valendo.
  const assuntoForaDaLista =
    value.tag != null &&
    !ASSUNTOS_CURADOS.some((c) => c.tag === value.tag) &&
    !vocabulario.includes(value.tag);

  /**
   * Debounce da busca → pai.
   *
   * ⚠️ O `value` lido aqui é o de um REF, e não o capturado no render. A versão
   * anterior fechava sobre o `value` do instante da digitação: quem digitava e
   * trocava de aba em menos de 250ms via a aba VOLTAR, porque o timer disparava
   * depois com o `tab` antigo no objeto. Estado que chega por callback não pode
   * ser reconstruído de uma foto velha.
   */
  const valorAtual = useRef(value);
  useEffect(() => {
    valorAtual.current = value;
  }, [value]);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (searchInput !== valorAtual.current.search) {
        onChange({ ...valorAtual.current, search: searchInput });
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput, onChange]);

  return (
    /*
     * `.list-top` da referência: 16px de respiro, filete embaixo, grade com
     * 10px de intervalo — e a ordem da folha: busca primeiro, as abas logo
     * embaixo dela. Os seletores e o alternador não existem na referência e
     * ficam depois das abas, que são a âncora visual da coluna.
     *
     * `grid-cols-1` NÃO É DECORAÇÃO — é o que impede o filtro de vazar para a
     * coluna da conversa.
     *
     * Sem ele, a grade implícita é uma coluna `auto`, dimensionada pelo
     * min-content do maior filho (a faixa de abas, 316px) e não pela largura da
     * coluna da lista (299px em `2xl`, 271px em `xl`). O bloco então desenhava
     * 17px — 45px em `xl` — para fora do cartão: o interruptor "Apenas não
     * lidos" nascia FORA do painel, meio escondido sob a coluna vizinha, e o
     * contador da última aba era cortado. `grid-cols-1` força a trilha
     * `minmax(0,1fr)`, que encolhe com a coluna; quem transborda por dentro (a
     * faixa de abas) quebra ou rola, sem arrastar o resto junto.
     *
     * O recuo horizontal é `3.5` (14px), a MESMA margem da linha da lista
     * (`ConversationListItem`, `px-3.5`). Duas margens diferentes na mesma
     * coluna desalinhavam o campo de busca do avatar em 2px — pouco por linha,
     * visível na coluna inteira.
     */
    <div className="grid grid-cols-1 gap-2 border-b border-border bg-card px-3.5 py-3">
      <Input
        value={searchInput}
        onChange={(e) => setSearchInput(e.target.value)}
        placeholder={t("Buscar por nome, telefone ou mensagem…")}
        // `.input` da referência: 38px, raio 8, 12px de recuo — sem ícone,
        // a folha não tem lupa e o placeholder já diz o que é o campo.
        className="h-11 rounded-lg bg-muted px-3 text-sm lg:h-[38px]"
        aria-label={t("Buscar conversas")}
      />

      {/*
        FILTRO, NÃO ABA. Estas cinco opções filtram a MESMA lista — não existe
        painel por aba. O `Tabs` do Radix exige painel: sem `TabsContent`, cada
        gatilho sai com `aria-controls="…-content-unassigned"`, que o axe reprova
        como valor ARIA inválido (crítico) e o leitor de tela ignora. Medido em
        17/11/2026 em `/app/inbox`.
        O padrão certo para "escolher um recorte" é botão com `aria-pressed`
        dentro de um grupo rotulado — o visual é o mesmo (as classes de estado
        trocam `data-[state=active]` por `aria-pressed`).
      */}
      <div
        role="group"
        aria-label={t("Filtro de conversas")}
        className="flex h-auto w-full max-w-full flex-wrap gap-1 rounded-[9px] border-b-0 bg-muted/60 p-0.5"
      >
        {/* `.tabs` da referência é `display:flex;gap:4px` — e o flex aqui não é
            detalhe de estilo, é o que impede os rótulos de colidir. A versão em
            `grid` + `minmax(0,1fr)` dava colunas iguais MENORES que o texto
            ("Automático" mede ~64px onde a coluna tinha ~44px em 272px de
            largura) e o `justify-center` transbordava para os dois lados: as
            abas vizinhas se sobrepunham. No flex, `min-width:auto` do filho
            dá piso no tamanho do conteúdo. Esse piso é o número que importa:
            as cinco abas com contador medem 316px, e a coluna da lista oferece
            267px de conteúdo em `2xl` (239px em `xl`) — não cabem em uma linha
            em nenhuma das duas faixas. `flex-wrap` quebra em duas linhas e
            mantém TODOS os rótulos e contadores visíveis; sem ele a última aba
            transbordava o cartão e o "417" do Automático era cortado. */}
        <>
          {tabs.map((tab) => {
            const meta = INBOX_TABS.find((t) => t.value === tab)!;
            const count = countFor[tab];
            return (
              <button
                key={tab}
                type="button"
                aria-pressed={value.tab === tab}
                onClick={() => onChange({ ...value, tab })}
                // `.tabs button` da referência: `flex:1` (divide sobrando, sem
                // ficar menor que o rótulo), raio 7, e o segmented control no
                // ativo — `--surface-2` + filete inset de `--line`. O
                // sublinhado base some porque o `border-transparent` ativo
                // vence o `border-accent` do primitivo. `px-0.5`/`gap-0.5` em
                // vez de 4px porque são CINCO abas na coluna (a referência
                // tem quatro em 330px): o aperto é o suficiente para caber o
                // máximo de abas por linha, e o `flex-wrap` acima resolve o
                // resto quebrando a faixa.
                className="inline-flex min-h-11 flex-1 items-center justify-center gap-0.5 rounded-[7px] px-0.5 py-1.5 text-[12px] font-medium text-muted-foreground hover:text-foreground aria-pressed:bg-muted aria-pressed:text-foreground aria-pressed:shadow-[inset_0_0_0_1px_var(--color-border)] lg:min-h-8"
              >
                {t(meta.label)}
                {/* Contador na cor da marca em negrito — é o número que a aba
                    existe para responder, e em cinza ele disputava atenção com
                    o próprio rótulo (referência: `.tabs b` em `--brand`). */}
                {typeof count === "number" && count > 0 && (
                  <span className="text-[12px] font-bold text-accent-ink tabular-nums">
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </>
      </div>

      {showChannelSwitch && (
        <Select
          value={value.channel_session_id ?? "all"}
          onValueChange={(v) =>
            onChange({ ...value, channel_session_id: v === "all" ? undefined : v })
          }
        >
          <SelectTrigger
            className="h-[38px] rounded-lg bg-muted text-sm shadow-none"
            aria-label={t("Filtrar por número de WhatsApp")}
          >
            <SelectValue placeholder={t("Todos os números")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("Todos os números")}</SelectItem>
            {filtroForaDaLista && value.channel_session_id != null && (
              <SelectItem value={value.channel_session_id}>{t("Número removido")}</SelectItem>
            )}
            {channels?.map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {channelLabel(c)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}

      <Select
        value={value.tag ?? "all"}
        onValueChange={(v) => onChange({ ...value, tag: v === "all" ? undefined : v })}
      >
        <SelectTrigger
          className="h-[38px] rounded-lg bg-muted text-sm shadow-none"
          aria-label={t("Filtrar por assunto")}
        >
          <SelectValue placeholder={t("Todos")} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">{t("Todos")}</SelectItem>
          {ASSUNTOS_CURADOS.map((a) => (
            <SelectItem key={a.tag} value={a.tag}>
              {t(a.label)}
            </SelectItem>
          ))}
          {assuntoForaDaLista && value.tag && (
            <SelectItem value={value.tag}>{value.tag}</SelectItem>
          )}
          {extras.map((tag) => (
            <SelectItem key={tag} value={tag}>
              {tag}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <div className="flex items-center justify-between">
        <Label htmlFor="only-unread" className="text-xs text-muted-foreground">
          {t("Apenas não lidos")}
        </Label>
        <Switch
          id="only-unread"
          checked={value.onlyUnread}
          onCheckedChange={(v) => onChange({ ...value, onlyUnread: v })}
        />
      </div>
    </div>
  );
}
