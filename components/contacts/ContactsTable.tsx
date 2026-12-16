"use client";

import { useLocaleDeData } from "@/hooks/i18n/useLocaleDeData";

import type { Locale } from "date-fns";

import { useT } from "@/hooks/i18n/useT";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { format, formatRelative, isToday, isYesterday } from "date-fns";
import { nexusToast as toast } from "@/components/nexus-ui/feedback/nexus-toast";
import { CaretDown, CaretUp, ChatCircle, Trash } from "@/lib/ui/icons";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { NexusConfirmDialog } from "@/components/nexus-ui/forms/NexusConfirmDialog";
import { useDeleteContact } from "@/hooks/contacts/useDeleteContact";
import type { ContactOrderBy } from "@/lib/schemas/contacts";
import type { Contact } from "@/lib/types/contacts";
import { rotuloDoContato } from "@/lib/contacts/rotulo-do-contato";
import { hrefDoContato } from "@/lib/contacts/url-da-lista";
import { phoneForDisplay } from "@/lib/channels/phone-variants";

interface Props {
  contacts: Contact[];
  orderBy: ContactOrderBy;
  orderDir: "asc" | "desc";
  onSort: (column: ContactOrderBy) => void;
  /** Seleção (§22 ações em massa). Ausente = tabela sem seleção (comportamento atual). */
  selecionados?: string[];
  onSelecaoChange?: (ids: string[]) => void;
  /** Caminho da lista com os filtros ativos, para o Voltar do detalhe. */
  voltar?: string;
}

function displayName(c: Contact, t: (texto: string) => string = (texto) => texto): string {
  return rotuloDoContato(c, t);
}

/** Hoje/ontem: relativo ("há 2 horas", "ontem"). Mais antigo: data, não dia da semana. */
// `locale` ANTES de `now`, e não depois: `now` tem default, e um parâmetro
// obrigatório atrás de um opcional obriga todo chamador a passar os dois. O
// codemod acrescentou no fim, que é o certo em 22 dos 23 casos e o errado aqui.
function formatUltimaAtividade(iso: string, locale: Locale, now = new Date()): string {
  const d = new Date(iso);
  if (isToday(d) || isYesterday(d)) {
    return formatRelative(d, now, { locale: locale });
  }
  return format(d, "dd/MM/yyyy", { locale: locale });
}

function SortableHead({
  label,
  column,
  orderBy,
  orderDir,
  onSort,
  className,
}: {
  label: string;
  column: ContactOrderBy;
  orderBy: ContactOrderBy;
  orderDir: "asc" | "desc";
  onSort: (column: ContactOrderBy) => void;
  className?: string;
}) {
  const active = orderBy === column;
  const muted = "text-muted-foreground";
  const emphasis = "text-foreground";

  return (
    <TableHead
      className={className}
      // `aria-sort` é atributo de `columnheader`, não de botão: no `<button>`
      // o axe reprova (aria-allowed-attr, crítico), e o leitor de tela ignora
      // a ordenação. Medido em 17/11/2026 em `/app/contacts` (4 colunas).
      aria-sort={active ? (orderDir === "asc" ? "ascending" : "descending") : "none"}
    >
      <button
        type="button"
        onClick={() => onSort(column)}
        className="inline-flex items-center gap-1 font-medium hover:text-foreground"
      >
        {label}
        <span className="inline-flex flex-col -space-y-1" aria-hidden>
          <CaretUp
            size={12}
            weight="bold"
            className={active && orderDir === "asc" ? emphasis : muted}
          />
          <CaretDown
            size={12}
            weight="bold"
            className={active && orderDir === "desc" ? emphasis : muted}
          />
        </span>
      </button>
    </TableHead>
  );
}

export function ContactsTable({
  contacts,
  orderBy,
  orderDir,
  onSort,
  selecionados,
  onSelecaoChange,
  voltar,
}: Props) {
  const localeDaData = useLocaleDeData();
  const t = useT();
  const del = useDeleteContact();
  const [alvo, setAlvo] = useState<Contact | null>(null);
  const [abrindo, setAbrindo] = useState<string | null>(null);
  const router = useRouter();
  const qc = useQueryClient();

  const comSelecao = selecionados !== undefined && onSelecaoChange !== undefined;
  const todosIds = contacts.map((c) => c.id);
  const todosMarcados = comSelecao && contacts.length > 0 && todosIds.every((id) => selecionados.includes(id));
  const algunsMarcados = comSelecao && todosIds.some((id) => selecionados.includes(id)) && !todosMarcados;

  function alternarTodos(marcar: boolean) {
    if (!onSelecaoChange) return;
    if (marcar) {
      onSelecaoChange([...new Set([...(selecionados ?? []), ...todosIds])]);
    } else {
      onSelecaoChange((selecionados ?? []).filter((id) => !todosIds.includes(id)));
    }
  }

  function alternarUm(id: string, marcar: boolean) {
    if (!onSelecaoChange) return;
    onSelecaoChange(
      marcar
        ? [...new Set([...(selecionados ?? []), id])]
        : (selecionados ?? []).filter((s) => s !== id),
    );
  }

  async function iniciarConversa(c: Contact) {
    if (!c.phone_number || abrindo) return;
    setAbrindo(c.id);
    try {
      const res = await fetch("/api/v1/conversations/open-with-contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contact_id: c.id, phone_number: c.phone_number }),
      });
      const json = (await res.json()) as {
        data?: { conversation_id: string };
        error?: { message?: string };
      };
      if (!res.ok || !json.data?.conversation_id) {
        throw new Error(json.error?.message ?? t("Não foi possível abrir a conversa."));
      }
      await qc.invalidateQueries({ queryKey: ["contacts"] });
      router.push(`/app/inbox?id=${json.data.conversation_id}`);
    } catch (err) {
      toast.error(err instanceof Error ? t(err.message) : t("Não foi possível abrir a conversa."));
    } finally {
      setAbrindo(null);
    }
  }

  return (    <>
    <div className="overflow-x-auto">
    <Table>
      <TableHeader>
        <TableRow>
          {comSelecao ? (
            <TableHead className="w-[40px]">
              <input
                type="checkbox"
                className="h-4 w-4 accent-current"
                checked={Boolean(todosMarcados)}
                ref={(el) => {
                  if (el) el.indeterminate = Boolean(algunsMarcados);
                }}
                onChange={(e) => alternarTodos(e.target.checked)}
                aria-label={t("Selecionar todos")}
              />
            </TableHead>
          ) : null}
          <SortableHead
            label={t("Nome")}
            column="display_name"
            orderBy={orderBy}
            orderDir={orderDir}
            onSort={onSort}
          />
          <SortableHead
            className="hidden md:table-cell"
            label={t("Email")}
            column="email"
            orderBy={orderBy}
            orderDir={orderDir}
            onSort={onSort}
          />
          <SortableHead
            label={t("Telefone")}
            column="phone_number"
            orderBy={orderBy}
            orderDir={orderDir}
            onSort={onSort}
          />
          <TableHead className="hidden md:table-cell">{t("Cidade/UF")}</TableHead>
          <TableHead className="hidden lg:table-cell">{t("Tags")}</TableHead>
          <SortableHead
            className="hidden lg:table-cell"
            label={t("Última atividade")}
            column="last_activity_at"
            orderBy={orderBy}
            orderDir={orderDir}
            onSort={onSort}
          />
          <TableHead>{t("Status")}</TableHead>
          <TableHead className="w-[88px]">
            <span className="sr-only">{t("Ações")}</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {contacts.map((c) => (
          <TableRow key={c.id} className="cursor-pointer">
            {comSelecao ? (
              <TableCell onClick={(e) => e.stopPropagation()}>
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-current"
                  checked={(selecionados ?? []).includes(c.id)}
                  onChange={(e) => alternarUm(c.id, e.target.checked)}
                  aria-label={`${t("Selecionar")} ${displayName(c, t)}`}
                />
              </TableCell>
            ) : null}
            {/* `truncate` + `title`: nome composto cabe em uma linha; o de 128
                caracteres do import de planilha também. Sem isso a linha da
                tabela triplicava de altura — medido em 17/11/2026 com um nome
                realista (97 px) e um patológico com emoji (177 px), contra os
                ~44 px de uma linha normal. O nome inteiro continua no `title` e
                na ficha do contato. */}
            <TableCell className="max-w-[240px] font-medium">
              <Link
                href={hrefDoContato(c.id, voltar)}
                className="block truncate hover:underline"
                title={displayName(c)}
              >
                {displayName(c)}
              </Link>
            </TableCell>
            <TableCell className="hidden max-w-[220px] truncate text-muted-foreground md:table-cell" title={c.email ?? undefined}>
              {c.email ?? "—"}
            </TableCell>
            <TableCell className="text-muted-foreground">
              {c.phone_number ? phoneForDisplay(c.phone_number) : "—"}
            </TableCell>
            <TableCell className="hidden text-muted-foreground md:table-cell">
              {[c.cidade, c.uf].filter(Boolean).join("/") || "—"}
            </TableCell>
            <TableCell className="hidden lg:table-cell">
              <div className="flex flex-wrap gap-1">
                {c.tags.length === 0
                  ? <span className="text-muted-foreground text-xs">—</span>
                  : c.tags.map((tag) => (
                      <Badge key={tag} variant="neutral">{tag}</Badge>
                    ))}
              </div>
            </TableCell>
            <TableCell className="hidden text-muted-foreground lg:table-cell text-sm">
              {c.last_activity_at
                ? formatUltimaAtividade(c.last_activity_at, localeDaData)
                : "—"}
            </TableCell>
            <TableCell>
              <div className="flex flex-wrap gap-1">
                {c.is_anonymized && <Badge variant="destructive">{t("Anonimizado")}</Badge>}
                {c.is_blocked && <Badge variant="warning">{t("Bloqueado")}</Badge>}
                {!c.is_anonymized && !c.is_blocked && (
                  <Badge variant="success">{t("Ativo")}</Badge>
                )}
              </div>
            </TableCell>
            <TableCell>
              <div className="flex items-center justify-end gap-0.5">
                {c.conversa ? (
                  <Button variant="ghost" size="icon" className="h-8 w-8" asChild>
                    <Link
                      href={`/app/inbox?id=${c.conversa.id}`}
                      title={t("Abrir conversa no Inbox")}
                      aria-label={`${t("Abrir conversa com")} ${displayName(c, t)} ${t("no Inbox")}`}
                    >
                      <ChatCircle size={16} weight="regular" aria-hidden />
                      {c.conversa.unread > 0 && (
                        <span className="sr-only">{c.conversa.unread} {t("sem ler")}</span>
                      )}
                    </Link>
                  </Button>
                ) : c.phone_number ? (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8"
                    title={t("Iniciar conversa no Inbox")}
                    aria-label={`${t("Iniciar conversa com")} ${displayName(c, t)} ${t("no Inbox")}`}
                    disabled={abrindo === c.id}
                    onClick={() => void iniciarConversa(c)}
                  >
                    <ChatCircle size={16} weight="regular" aria-hidden />
                  </Button>
                ) : null}
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 text-muted-foreground hover:text-error-fg"
                  title={t("Excluir cliente")}
                  aria-label={`${t("Excluir cliente")} ${displayName(c, t)}`}
                  onClick={() => setAlvo(c)}
                >
                  <Trash size={16} weight="regular" aria-hidden />
                </Button>
              </div>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
    </div>

    {alvo && (
      <NexusConfirmDialog
        aberto
        aoFechar={(open) => {
          if (!open) setAlvo(null);
        }}
        title={t("Excluir cliente?")}
        description={`${t("Isso remove")} ${displayName(alvo, t)} ${t("e a conversa associada, se houver. Esta ação não pode ser desfeita.")}`}
        confirmLabel={t("Excluir")}
        busyLabel={t("Excluindo…")}
        busy={del.isPending}
        onConfirm={async () => {
          await del.mutateAsync(alvo.id);
          toast.success(t("Cliente excluído."));
        }}
      />
    )}
    </>
  );
}
