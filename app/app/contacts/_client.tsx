"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useT } from "@/hooks/i18n/useT";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { ROLE_RANK } from "@/lib/auth/types";
import { MapPin, Plus, UploadSimple, UsersThree } from "@/lib/ui/icons";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { NexusErrorState } from "@/components/nexus-ui/feedback/NexusErrorState";
import { NexusTableSkeleton } from "@/components/nexus-ui/feedback/NexusSkeleton";
import { NexusPageHeader } from "@/components/nexus-ui/layout/NexusPageHeader";
import { AvisoSemConexao } from "@/components/nexus-ui/feedback/AvisoSemConexao";
import {
  FilterBar,
  FilterChips,
  FilterPrimary,
  FilterSearch,
  FilterSelect,
  type ActiveChip,
} from "@/components/filters/FilterBar";
import { useContactList } from "@/hooks/contacts/useContactList";
import { useContactCities } from "@/hooks/contacts/useContactCities";
import { ContactsTable } from "@/components/contacts/ContactsTable";
import { AbasDeClientes } from "@/components/contacts/AbasDeClientes";
import { BulkTagBar } from "./_bulkbar";
import { NewContactDialog } from "@/components/contacts/NewContactDialog";
import { ImportContactsDialog } from "@/components/contacts/ImportContactsDialog";
import { EmptyContacts } from "@/components/empty";
import type { ContactOrderBy } from "@/lib/schemas/contacts";
import type { CidadeCanonica } from "@/lib/contacts/cidades";
import {
  CAMINHO_CLIENTES,
  lerFiltroCidadeDaUrl,
  queryComCidade,
  urlDaListaComQuery,
} from "@/lib/contacts/url-da-lista";
import { substituirQueryDaUrl } from "@/lib/navigation/shallow";

const SOURCE_OPTIONS = [
  { value: "manual", label: "Manual" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "nuvemshop", label: "Nuvemshop" },
  { value: "import_csv", label: "Importado (CSV)" },
];

const PAGE_SIZE_OPTIONS = [25, 50, 100] as const;

export function ContactsListClient({
  inicial,
}: {
  /**
   * `cidades` são as VARIANTES cruas da mesma cidade (o link do widget manda
   * uma por grafia). O filtro é `cidade IN (variantes)`.
   */
  inicial?: { cidades?: string[]; uf?: string; ufDivergenteDe?: string };
} = {}) {
  const t = useT();
  const { user, activeOrg } = useAuth();
  const podeCorrigirUf = Boolean(
    user.is_platform_admin ||
      (activeOrg && ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager),
  );
  const params = useSearchParams();
  const paramsString = params.toString();
  const [filtroInicial] = useState(() => lerFiltroCidadeDaUrl(params, inicial));
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [tag, setTag] = useState<string | undefined>(undefined);
  const [source, setSource] = useState<string | undefined>(undefined);
  const [cidadeBase, setCidadeBase] = useState<CidadeCanonica | undefined>(
    filtroInicial.cidade,
  );
  const [uf, setUf] = useState<string | undefined>(filtroInicial.uf);
  // Link da linha divergente: só os contatos com UF diferente da resolvida.
  const [ufDivergenteDe, setUfDivergenteDe] = useState<string | undefined>(
    filtroInicial.ufDivergenteDe,
  );
  const [urlDaLista, setUrlDaLista] = useState(() => {
    if (paramsString) return urlDaListaComQuery(paramsString);
    return filtroInicial.cidade
      ? urlDaListaComQuery(queryComCidade("", filtroInicial.cidade.rotulo))
      : CAMINHO_CLIENTES;
  });
  const [orderBy, setOrderBy] = useState<ContactOrderBy>("last_activity_at");
  const [orderDir, setOrderDir] = useState<"asc" | "desc">("desc");
  const [limit, setLimit] = useState<number>(25);
  const [createOpen, setCreateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [selecionados, setSelecionados] = useState<string[]>([]);

  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput), 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // Opções do seletor de cidade: vêm da rota própria, não da página carregada.
  const cidadesQuery = useContactCities();
  const cidades = useMemo(() => cidadesQuery.data ?? [], [cidadesQuery.data]);

  // O rótulo canônico na URL (`?cidade=Ribeirão Preto/SP`) é resolvido para a
  // cidade da rota de cidades, com TODAS as variantes cruas — o `IN` do banco.
  const cidade = useMemo(() => {
    if (!cidadeBase) return undefined;
    return cidades.find((c) => c.rotulo === cidadeBase.rotulo) ?? cidadeBase;
  }, [cidadeBase, cidades]);

  const filters = useMemo(
    () => ({
      search,
      tag,
      source,
      cidade: cidade?.variantes,
      uf,
      uf_divergente_de: ufDivergenteDe,
      order_by: orderBy,
      order_dir: orderDir,
      limit,
    }),
    [search, tag, source, cidade, uf, ufDivergenteDe, orderBy, orderDir, limit],
  );
  const q = useContactList(filters);

  const allContacts = useMemo(() => q.data?.pages.flatMap((p) => p.data) ?? [], [q.data]);

  const tagOptions = useMemo(() => {
    const set = new Set<string>();
    for (const c of allContacts) for (const tag of c.tags) set.add(tag);
    return Array.from(set).sort();
  }, [allContacts]);

  const handleSort = useCallback(
    (column: ContactOrderBy) => {
      if (column === orderBy) {
        setOrderDir((d) => (d === "asc" ? "desc" : "asc"));
      } else {
        setOrderBy(column);
        setOrderDir(column === "display_name" ? "asc" : "desc");
      }
    },
    [orderBy],
  );

  function aplicarCidade(proxima: CidadeCanonica | undefined) {
    setCidadeBase(proxima);
    setUf(undefined);
    setUfDivergenteDe(undefined);
    const queryAtual =
      typeof window === "undefined"
        ? paramsString
        : window.location.search.replace(/^\?/, "");
    const query = queryComCidade(queryAtual, proxima?.rotulo);
    substituirQueryDaUrl(query);
    setUrlDaLista(urlDaListaComQuery(query));
  }

  function limparFiltros() {
    setSearchInput("");
    setSearch("");
    setTag(undefined);
    setSource(undefined);
    aplicarCidade(undefined);
  }

  const chips: ActiveChip[] = [];
  if (search) {
    chips.push({
      key: "busca",
      label: `${t("Buscar")}: ${search}`,
      onRemove: () => {
        setSearchInput("");
        setSearch("");
      },
    });
  }
  if (tag) {
    chips.push({ key: "tag", label: `${t("Tag")}: ${tag}`, onRemove: () => setTag(undefined) });
  }
  if (cidade) {
    chips.push({
      key: "cidade",
      label: `${t("Cidade")}: ${cidade.rotulo}`,
      onRemove: () => aplicarCidade(undefined),
    });
  }
  if (source) {
    chips.push({
      key: "origem",
      label: `${t("Origem")}: ${t(SOURCE_OPTIONS.find((s) => s.value === source)?.label ?? source)}`,
      onRemove: () => setSource(undefined),
    });
  }

  return (
    <div className="space-y-4 p-6">
      <NexusPageHeader
        title={t("Clientes")}
        subtitle={t("Customer 360 — busque, filtre e gerencie clientes.")}
        actions={
          /*
            Empilha no mobile (largura cheia) e só fica lado a lado a partir
            de `sm`: numa tela de 390px dois botões `shrink-0` comprimiam os
            rótulos. O `NexusPageHeader` já empilha título × ações; aqui só
            faltava as ações empilharem entre si.
          */
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center sm:justify-end">
            {/* A fila de revisão de duplicados nasce aqui: é onde o operador
                vê o cadastro. A tela consulta para agent+ e só deixa fundir
                ou descartar com gestor — o botão não é um link morto. */}
            <Button asChild variant="outline" className="w-full sm:w-auto">
              <Link href="/app/clientes/duplicados">
                <UsersThree size={16} weight="bold" aria-hidden />
                <span>{t("Revisar duplicados")}</span>
              </Link>
            </Button>
            {podeCorrigirUf ? (
              <Button asChild variant="outline" className="w-full sm:w-auto">
                <Link href="/app/clientes/corrigir-uf">
                  <MapPin size={16} weight="bold" aria-hidden />
                  <span>{t("Corrigir UF")}</span>
                </Link>
              </Button>
            ) : null}
            <Button
              variant="outline"
              onClick={() => setImportOpen(true)}
              className="w-full sm:w-auto"
            >
              <UploadSimple size={16} weight="bold" aria-hidden />
              <span>{t("Importar CSV")}</span>
            </Button>
            <Button onClick={() => setCreateOpen(true)} className="w-full sm:w-auto">
              <Plus size={16} weight="bold" aria-hidden />
              <span>{t("Novo cliente")}</span>
            </Button>
          </div>
        }
      />

      <AbasDeClientes ativa="todos" />

      <FilterBar>
        <FilterPrimary>
          <FilterSearch
            id="busca-contatos"
            label={t("Buscar")}
            value={searchInput}
            onChange={setSearchInput}
            placeholder={t("Buscar por nome, email ou telefone…")}
            dataTestId="busca-contatos"
          />
          <FilterSelect
            id="filtro-tag"
            label={t("Tag")}
            value={tag ?? ""}
            onChange={(v) => setTag(v || undefined)}
            options={tagOptions.map((tagOption) => ({ value: tagOption, label: tagOption }))}
            allLabel={t("Todas")}
          />
          <FilterSelect
            id="filtro-cidade"
            label={t("Cidade")}
            value={cidade?.rotulo ?? ""}
            onChange={(v) => aplicarCidade(cidades.find((c) => c.rotulo === v))}
            options={cidades.map((c) => ({ value: c.rotulo, label: c.rotulo }))}
            allLabel={t("Todas as cidades")}
          />
          <FilterSelect
            id="filtro-origem"
            label={t("Origem")}
            value={source ?? ""}
            onChange={(v) => setSource(v || undefined)}
            options={SOURCE_OPTIONS.map((s) => ({
              value: s.value,
              label: t(s.label),
            }))}
            allLabel={t("Todas as origens")}
          />
          <FilterSelect
            id="filtro-por-pagina"
            label={t("Por página")}
            value={String(limit)}
            onChange={(v) => setLimit(Number(v))}
            options={PAGE_SIZE_OPTIONS.map((n) => ({ value: String(n), label: String(n) }))}
          />
        </FilterPrimary>

        <FilterChips chips={chips} onClearAll={limparFiltros} clearLabel={t("Limpar filtros")} />
      </FilterBar>

      {q.isLoading ? (
        <NexusTableSkeleton rows={5} />
      ) : q.isError ? (
        <NexusErrorState
          description={t("Erro ao carregar clientes.")}
          onRetry={() => q.refetch()}
        />
      ) : allContacts.length === 0 ? (
        <Card className="hover-raise p-2">
          <EmptyContacts />
        </Card>
      ) : (
        <>
          {selecionados.length > 0 ? (
            <BulkTagBar selecionados={selecionados} onLimpar={() => setSelecionados([])} />
          ) : null}
          <Card className="hover-raise overflow-hidden">
            <ContactsTable
              contacts={allContacts}
              orderBy={orderBy}
              orderDir={orderDir}
              onSort={handleSort}
              selecionados={selecionados}
              onSelecaoChange={setSelecionados}
              voltar={urlDaLista}
            />
          </Card>
          <div className="flex flex-col items-center gap-2 sm:flex-row sm:justify-between">
            <p className="text-sm text-muted-foreground">
              {allContacts.length} {allContacts.length === 1 ? t("cliente") : t("clientes")}
              {q.hasNextPage ? ` ${t("carregados — há mais resultados")}` : ""}
            </p>
            {q.hasNextPage &&
              // OFFLINE, A BUSCA FICA PAUSADA — e a tela tem de dizer isso.
              // O TanStack Query, no modo `online` (padrão), não dispara a
              // requisição sem rede: sem este ramo, o botão continuava escrito
              // "Carregar mais" e o clique não fazia absolutamente nada.
              // Medido em 17/11/2026 com o navegador offline: 0 requisições, 0
              // toasts, 0 mudança de estado.
              (q.isPaused ? (
                <AvisoSemConexao />
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => q.fetchNextPage()}
                  disabled={q.isFetchingNextPage}
                >
                  {q.isFetchingNextPage ? t("Carregando…") : t("Carregar mais")}
                </Button>
              ))}
          </div>
        </>
      )}

      <NewContactDialog open={createOpen} onOpenChange={setCreateOpen} />
      <ImportContactsDialog open={importOpen} onOpenChange={setImportOpen} />
    </div>
  );
}
