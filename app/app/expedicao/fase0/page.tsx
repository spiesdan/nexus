import type { Metadata } from "next";

import { MesaFase0 } from "@/components/expedicao/live-ops/mesa-fase0";
import { requireAuth } from "@/lib/auth/server";
import { estadoEnsaioSchema } from "@/lib/expedicao-bff/contratos-fase0";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Expedição — prévia Fase 0" };

/**
 * P3-Fase 0 — rota interna isolada, NÃO linkada no menu e sem substituir
 * `/app/expedicao`. Usa somente fixture determinística; o segmento `fase0`
 * some na virada P7. `estado`/`carga` são parâmetros de ensaio da evidência.
 */
export default async function ExpedicaoFase0Page({
  searchParams,
}: {
  searchParams: Promise<{ estado?: string; carga?: string }>;
}) {
  await requireAuth();
  const sp = await searchParams;
  const estado = estadoEnsaioSchema.safeParse(sp.estado).success
    ? estadoEnsaioSchema.parse(sp.estado)
    : "dados";
  const carga = typeof sp.carga === "string" && sp.carga.length > 0 ? sp.carga : null;
  return <MesaFase0 estadoInicial={estado} cargaInicial={carga} />;
}
