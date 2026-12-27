import type { Metadata } from "next";

import { SobreLicencas } from "@/components/expedicao/ajuda/sobre-licencas";
import { marcaDaSaida } from "@/lib/branding/saida";
import { resolverFontePublica } from "@/lib/expedicao-bff/fonte-publica";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Sobre e licenças" };

/**
 * Alias público do contrato G2 para "Sobre e licenças" (LIC-01/03/05/P01):
 * o conteúdo canônico é o mesmo componente de `/ajuda/sobre`
 * (`components/expedicao/ajuda/sobre-licencas.tsx`), sem duplicar texto nem
 * atribuição. A fonte C-06 (`EXPEDICAO_CODIGO_FONTE_URL`, `EXPEDICAO_VERSAO`,
 * `EXPEDICAO_COMMIT`, `EXPEDICAO_DATA_BUILD`) é lida do ambiente do operador;
 * sem configuração válida a página mostra "Não configurado" e não inventa URL.
 */
export default async function SobreELicencasPage() {
  const marca = await marcaDaSaida(null);
  const fonte = resolverFontePublica(process.env);
  return (
    <main id="conteudo" className="min-h-dvh bg-bg px-4 py-4 text-text sm:px-6 sm:py-8">
      <SobreLicencas fonte={fonte} nomeDaMarca={marca.nome} />
    </main>
  );
}
