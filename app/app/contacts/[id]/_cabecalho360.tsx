"use client";

import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { NexusPageHeader } from "@/components/nexus-ui/layout/NexusPageHeader";
import { useT } from "@/hooks/i18n/useT";
import { CaretLeft, PencilSimple } from "@/lib/ui/icons";
import { ROTULO_RECOMPRA, type HistoricoCompra } from "@/lib/comercial/radar-compras";
import { rotuloDoContato } from "@/lib/contacts/rotulo-do-contato";
import { phoneForDisplay } from "@/lib/channels/phone-variants";
import type { Contact } from "@/lib/types/contacts";
import { useResumo360 } from "./_resumo360";

/**
 * Cabeçalho 360°: identidade (nome, email, telefone), tags, situação de
 * recompra e negócios em aberto. Os números comerciais (última compra,
 * acumulado) moram na Visão geral desde a PR A (#1165) — repeti-los aqui daria
 * duas leituras do mesmo fato. Responsável NÃO aparece porque o campo não
 * existe no contato — inventar dono seria mentir; negócios em aberto com link
 * cumprem o papel sem falsificar.
 *
 * Título/subtítulo/ação moram no `NexusPageHeader` canônico; as badges e os
 * KPIs ficam num bloco logo abaixo. A tag `<header>` continua envolvendo TUDO
 * — o e2e `confirmar-dado-do-contato` ancora o email em `locator("header")`.
 */
export function Cabecalho360({
  contact,
  contactId,
  historico,
  voltarHref = "/app/contacts",
  onEdit,
}: {
  contact: Contact;
  contactId: string;
  historico: HistoricoCompra;
  voltarHref?: string;
  onEdit: () => void;
}) {
  const { resumo } = useResumo360(contactId);
  const t = useT();
  const displayName = rotuloDoContato(contact);
  const h = historico;
  const linhasDeContato = [
    contact.email,
    contact.phone_number ? phoneForDisplay(contact.phone_number) : null,
  ].filter(Boolean);

  return (
    <header className="space-y-3">
      <NexusPageHeader
        title={displayName}
        subtitle={linhasDeContato.length > 0 ? linhasDeContato.join(" • ") : undefined}
        navigation={
          <Link
            href={voltarHref}
            data-testid="voltar-clientes"
            className="inline-flex min-h-9 items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          >
            <CaretLeft size={14} aria-hidden />
            {t("Voltar")}
          </Link>
        }
        actions={
          !contact.is_anonymized ? (
            <Button variant="outline" onClick={onEdit} className="shrink-0">
              <PencilSimple size={16} weight="bold" aria-hidden />
              <span>{t("Editar")}</span>
            </Button>
          ) : undefined
        }
      />
      <div className="flex flex-wrap gap-1">
        {contact.tags.map((tag) => (
          <Badge key={tag} variant="neutral">
            {tag}
          </Badge>
        ))}
        {contact.tipo_pessoa === "J" && <Badge variant="info">PJ</Badge>}
        {contact.tipo_pessoa === "F" && <Badge variant="neutral">PF</Badge>}
        {h && h.situacao !== "ok" && (
          <Badge variant="warning">{ROTULO_RECOMPRA[h.situacao]}</Badge>
        )}
        {h && h.situacao === "ok" && <Badge variant="success">{t("Em dia")}</Badge>}
        {contact.is_blocked && <Badge variant="warning">{t("Bloqueado")}</Badge>}
        {contact.is_anonymized && <Badge variant="destructive">{t("Anonimizado")}</Badge>}
      </div>
      {resumo && resumo.leadsAbertos > 0 ? (
        <Badge variant="info">
          {t("Negócios em aberto")}: {resumo.leadsAbertos}
        </Badge>
      ) : null}
    </header>
  );
}
