import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { RodapePublico } from "@/components/publico/RodapePublico";
import { marcaDaSaida } from "@/lib/branding/saida";
import { resolverFontePublica } from "@/lib/expedicao-bff/fonte-publica";
import { consultarInspecaoPublica } from "@/lib/expedicao-bff/publico";
import { controladorDaInstalacao } from "@/lib/legal/controlador";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Inspeção pública",
  robots: { index: false, follow: false },
};

/**
 * GET /public/inspection/:token — inspeção pública pelo token forte do path.
 *
 * Token fraco, sem assinatura, expirado ou de outra organização não abre a
 * página: o helper devolve `null` e a resposta é o 404 uniforme. Quando a URL
 * traz `?org=<slug>`, o contexto é repassado ao helper, que confere se a
 * organização dona do token é a mesma (token de B em contexto A → 404
 * uniforme, ADV-PUB-03). A página não recebe nem imprime URL de storage
 * privado; só o formulário (título, descrição e se ainda aceita resposta). O
 * POST da resposta é do Backend.
 */
export default async function InspecaoPublicaPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ org?: string | string[] }>;
}) {
  const [{ token }, consulta] = await Promise.all([params, searchParams]);
  const orgBruto = consulta.org;
  const org = Array.isArray(orgBruto) ? orgBruto[0] : orgBruto;
  const inspecao = await consultarInspecaoPublica({ token, org: org ?? null });

  if (!inspecao) notFound();

  const marca = await marcaDaSaida(null);
  const fonte = resolverFontePublica(process.env);
  const controlador = controladorDaInstalacao();

  return (
    <main id="conteudo" className="min-h-dvh bg-bg px-4 py-6 text-text sm:px-6 sm:py-10">
      <div className="mx-auto w-full max-w-2xl space-y-6">
        <header className="space-y-2">
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            {marca.nome} · Inspeção pública
          </p>
          <h1 className="text-2xl font-medium tracking-tight">{inspecao.formulario.titulo}</h1>
          <p className="break-words text-sm text-muted-foreground">
            {inspecao.formulario.descricao}
          </p>
        </header>

        <section
          aria-labelledby="resposta-titulo"
          className="space-y-2 rounded-xl border border-border bg-surface p-5"
        >
          <h2 id="resposta-titulo" className="text-base font-medium">
            Resposta
          </h2>
          <p className="text-sm text-muted-foreground">
            {inspecao.pode_responder
              ? "Este formulário está aberto para resposta por este link."
              : "Este formulário não está mais aceitando respostas."}
          </p>
        </section>

        <RodapePublico fonte={fonte} controlador={controlador} />
      </div>
    </main>
  );
}
