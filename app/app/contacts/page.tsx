import { ContactsListClient } from "./_client";

export const dynamic = "force-dynamic";

/**
 * A lista aceita drill-down por cidade/UF e "sem cidade" pelo widget de
 * Indicadores. Os valores inválidos são ignorados, como em Pedidos.
 *
 * `uf_divergente_de` é o link da LINHA DIVERGENTE do widget por cidade: abre só
 * os contatos daquela cidade cuja UF do cadastro difere da resolvida (Imbituva
 * cadastrada como SC quando o IBGE só tem PR). É filtro próprio, não `?uf=`.
 *
 * `cidade` chega REPETIDA (`?cidade=Imbituva&cidade=IMBITUVA`): o link manda
 * todas as grafias do código IBGE, senão o operador corrige só a variante mais
 * comum e o restante continua na fila.
 */
export default async function ContactsPage({
  searchParams,
}: {
  searchParams: Promise<{
    cidade?: string | string[];
    uf?: string;
    uf_divergente_de?: string;
  }>;
}) {
  const params = await searchParams;
  const cidades = (Array.isArray(params.cidade) ? params.cidade : [params.cidade])
    .map((cidade) => cidade?.trim() ?? "")
    .filter((cidade) => cidade.length > 0);
  const uf = params.uf?.trim().toUpperCase() || undefined;
  const ufDivergenteDe = params.uf_divergente_de?.trim().toUpperCase() || undefined;
  // A chave remonta o cliente quando uma navegação do menu troca a query (por
  // exemplo, sair da lista filtrada e entrar de novo pelo item Clientes).
  const chave = JSON.stringify([cidades, uf ?? "", ufDivergenteDe ?? ""]);
  return (
    <ContactsListClient
      key={chave}
      inicial={cidades.length > 0 ? { cidades, uf, ufDivergenteDe } : undefined}
    />
  );
}
