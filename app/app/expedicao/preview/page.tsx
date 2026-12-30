import { notFound, redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { env } from "@/lib/env";
import { lerOpcoesDaPrevia, previewF1Habilitada } from "@/lib/expedicao/live-ops/preview";

import { LiveOpsPreview } from "./_cliente";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Expedição · Live Ops (prévia)",
};

/**
 * PRÉVIA F1 — Live Ops atrás de flag (`EXPEDICAO_F1_PREVIEW=1`).
 *
 * A UI antiga em `/app/expedicao` continua sendo a de produção; esta rota é
 * somente leitura, roda dentro da casca real (sidebar + topbar) e consome os
 * tokens `--map-*` e fixtures no formato do contrato B1 enquanto o endpoint
 * do Backend não está na main. Motorista segue redirecionado para "Minhas
 * entregas" (F1.7). Sem flag, a rota responde 404.
 */
export default async function ExpedicaoPreviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!previewF1Habilitada(env.EXPEDICAO_F1_PREVIEW)) notFound();

  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  if (activeOrg.motorista === true) redirect("/app/expedicao");

  const opcoes = lerOpcoesDaPrevia(await searchParams, env.EXPEDICAO_F1_FONTE);
  return (
    <LiveOpsPreview
      opcoes={opcoes}
      papel={activeOrg.role}
      chaveGoogleMapa={env.EXPEDICAO_F1_GOOGLE_MAPS_BROWSER_KEY.trim()}
    />
  );
}
