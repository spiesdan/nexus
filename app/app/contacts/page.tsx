import { ContactsListClient } from "./_client";

export const dynamic = "force-dynamic";

/**
 * A lista aceita drill-down por cidade/UF e "sem cidade" pelo widget de
 * Indicadores. Os valores inválidos são ignorados, como em Pedidos.
 */
export default async function ContactsPage({
  searchParams,
}: {
  searchParams: Promise<{ cidade?: string; uf?: string }>;
}) {
  const params = await searchParams;
  const cidade = params.cidade?.trim() || undefined;
  const uf = params.uf?.trim().toUpperCase() || undefined;
  return <ContactsListClient inicial={cidade ? { cidade, uf } : undefined} />;
}
