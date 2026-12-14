import { ContactsListClient } from "./_client";

export const dynamic = "force-dynamic";

/**
 * A lista aceita drill-down por cidade/UF e "sem cidade" pelo widget de
 * Indicadores. Os valores inválidos são ignorados, como em Pedidos.
 *
 * `uf_divergente_de` é o link da LINHA DIVERGENTE do widget por cidade: abre só
 * os contatos daquela cidade cuja UF do cadastro difere da resolvida (Imbituva
 * cadastrada como SC quando o IBGE só tem PR). É filtro próprio, não `?uf=`.
 */
export default async function ContactsPage({
  searchParams,
}: {
  searchParams: Promise<{ cidade?: string; uf?: string; uf_divergente_de?: string }>;
}) {
  const params = await searchParams;
  const cidade = params.cidade?.trim() || undefined;
  const uf = params.uf?.trim().toUpperCase() || undefined;
  const ufDivergenteDe = params.uf_divergente_de?.trim().toUpperCase() || undefined;
  return (
    <ContactsListClient
      inicial={cidade ? { cidade, uf, ufDivergenteDe } : undefined}
    />
  );
}
