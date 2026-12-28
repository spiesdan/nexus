import Link from "next/link";

import type { FontePublica } from "@/lib/expedicao-bff/fonte-publica";
import type { ControladorPublico } from "@/lib/legal/controlador";

const CLASSE_LINK =
  "inline-flex min-h-11 items-center justify-center px-1 underline underline-offset-4 hover:text-foreground";

/**
 * Rodapé legal das páginas públicas da Expedição (tracking e inspeção).
 *
 * Atende L1/L6 e ADV-PUB-P01: controlador ou estado honesto "Não configurado",
 * links literais de política e termos, "Sobre e licenças" e "Código-fonte
 * (AGPL)" resolvido pelo contrato C-06 (sem configuração válida não inventa
 * URL). Nada aqui pode conter a marca Fleetbase.
 */
export function RodapePublico({
  fonte,
  controlador,
}: {
  readonly fonte: FontePublica | null;
  readonly controlador: Pick<
    ControladorPublico,
    "name" | "cnpj" | "dpo_email" | "contact_channel"
  >;
}) {
  const contatoPrivacidade = controlador.dpo_email ?? controlador.contact_channel ?? null;

  return (
    <footer
      aria-label="Informações legais"
      className="space-y-2 border-t border-border pt-4 text-xs text-muted-foreground"
      data-testid="rodape-publico"
    >
      <p className="break-words">
        <strong className="font-medium text-text">Controlador / operador:</strong>{" "}
        {controlador.name ?? "Não configurado"}
        {controlador.cnpj ? ` · CNPJ ${controlador.cnpj}` : ""}
        {contatoPrivacidade ? ` · Privacidade: ${contatoPrivacidade}` : ""}
      </p>
      <p className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
        <Link href="/ajuda/sobre" className={CLASSE_LINK}>
          Sobre e licenças
        </Link>
        {fonte ? (
          <a
            href={fonte.url}
            target="_blank"
            rel="noopener noreferrer"
            className={CLASSE_LINK}
          >
            Código-fonte (AGPL)
          </a>
        ) : (
          <span className="inline-flex min-h-11 items-center justify-center px-1">
            Código-fonte (AGPL): Não configurado
          </span>
        )}
      </p>
      <p className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
        <Link href="/legal/privacy" className={CLASSE_LINK}>
          Política de Privacidade
        </Link>
        <Link href="/legal/terms" className={CLASSE_LINK}>
          Termos de Uso
        </Link>
      </p>
    </footer>
  );
}
