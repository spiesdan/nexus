import Link from "next/link";

import type { FontePublica } from "@/lib/expedicao-bff/fonte-publica";

const CLASSE_LINK =
  "inline-flex min-h-11 items-center justify-center px-1 underline underline-offset-4 hover:text-foreground";

/**
 * Rodapé legal do login (ADV-AUTH-11, LIC-01/03/05/P01).
 *
 * O cadastro e o login ficam fora do shell; os links públicos precisam estar
 * no HTML inicial, sem JS. "Código-fonte (AGPL)" só vira âncora com a fonte
 * C-06 válida (https); sem configuração, mostra o estado honesto sem link.
 */
export function RodapeLogin({
  fonte,
  t,
}: {
  readonly fonte: FontePublica | null;
  readonly t: (texto: string) => string;
}) {
  return (
    <div className="space-y-1 text-xs text-muted-foreground" data-testid="login-rodape-licencas">
      <p className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
        <Link href="/ajuda/sobre" className={CLASSE_LINK}>
          {t("Sobre e licenças")}
        </Link>
        {fonte ? (
          <a
            href={fonte.url}
            target="_blank"
            rel="noopener noreferrer"
            className={CLASSE_LINK}
          >
            {t("Código-fonte (AGPL)")}
          </a>
        ) : (
          <span className="inline-flex min-h-11 items-center justify-center px-1">
            {t("Código-fonte (AGPL): Não configurado")}
          </span>
        )}
      </p>
      <p className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
        <Link href="/legal/privacy" className={CLASSE_LINK}>
          {t("Política de Privacidade")}
        </Link>
        <Link href="/legal/terms" className={CLASSE_LINK}>
          {t("Termos de Uso")}
        </Link>
      </p>
    </div>
  );
}
