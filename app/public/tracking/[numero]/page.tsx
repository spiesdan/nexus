import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { RodapePublico } from "@/components/publico/RodapePublico";
import { marcaDaSaida } from "@/lib/branding/saida";
import { resolverFontePublica } from "@/lib/expedicao-bff/fonte-publica";
import { consultarTrackingPublico } from "@/lib/expedicao-bff/publico";
import { tagDeIdioma } from "@/lib/i18n/datas";
import { IDIOMA_PADRAO } from "@/lib/i18n/idiomas";
import { controladorDaInstalacao } from "@/lib/legal/controlador";
import { FUSO_PADRAO } from "@/lib/tempo/fusos";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Acompanhamento da carga",
  robots: { index: false, follow: false },
};

function formatarDataHora(iso: string | null): string {
  if (!iso) return "Não informado";
  const data = new Date(iso);
  if (Number.isNaN(data.getTime())) return "Não informado";
  // Página pública não tem sessão para resolver o idioma pessoal; usa o
  // padrão do produto pela camada única de data (guarda de i18n).
  return new Intl.DateTimeFormat(tagDeIdioma(IDIOMA_PADRAO), {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: FUSO_PADRAO,
  }).format(data);
}

/**
 * GET /public/tracking/:numero — acompanhamento público da carga.
 *
 * A credencial é o token na query (`?token=`), conferido pelo helper do
 * Backend junto com o número; qualquer falha (token ausente/errado, token de
 * outra organização, número inexistente) vira o MESMO 404 uniforme. A página
 * renderiza somente o escopo mínimo devolvido pelo helper: número, status,
 * atualização e eventos. Nunca imprime o token no HTML.
 */
export default async function TrackingPublicoPage({
  params,
  searchParams,
}: {
  params: Promise<{ numero: string }>;
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  const [{ numero }, consulta] = await Promise.all([params, searchParams]);
  const tokenBruto = consulta.token;
  const token = Array.isArray(tokenBruto) ? tokenBruto[0] : tokenBruto;
  const tracking = await consultarTrackingPublico({ numero, token: token ?? null });

  if (!tracking) notFound();

  const marca = await marcaDaSaida(null);
  const fonte = resolverFontePublica(process.env);
  const controlador = controladorDaInstalacao();

  return (
    <main id="conteudo" className="min-h-dvh bg-bg px-4 py-6 text-text sm:px-6 sm:py-10">
      <div className="mx-auto w-full max-w-2xl space-y-6">
        <header className="space-y-2">
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            {marca.nome} · Acompanhamento público
          </p>
          <h1 className="text-2xl font-medium tracking-tight">Carga {tracking.numero}</h1>
          <p className="text-sm text-muted-foreground">
            <span className="font-medium text-text">{tracking.status}</span>
            {" · "}
            Atualizado em {formatarDataHora(tracking.atualizado_em)}
          </p>
        </header>

        <section
          aria-labelledby="andamento-titulo"
          className="space-y-3 rounded-xl border border-border bg-surface p-5"
        >
          <h2 id="andamento-titulo" className="text-base font-medium">
            Andamento
          </h2>
          {tracking.eventos.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhum evento registrado ainda.</p>
          ) : (
            <ol className="space-y-4">
              {tracking.eventos.map((evento, indice) => (
                <li
                  key={`${indice}-${evento.criado_em ?? ""}`}
                  className="space-y-1 border-l-2 border-border pl-3"
                >
                  <p className="break-words text-sm font-medium">{evento.descricao}</p>
                  <p className="text-xs text-muted-foreground">
                    {formatarDataHora(evento.criado_em)}
                  </p>
                </li>
              ))}
            </ol>
          )}
        </section>

        <RodapePublico fonte={fonte} controlador={controlador} />
      </div>
    </main>
  );
}
