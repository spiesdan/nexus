/** GET /api/v1/motorista-app/navigator/settings — mínimo N1, sem prometer N2. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { FEATURES_N1 } from "@/lib/motorista-app/features";
import { okApp } from "@/lib/motorista-app/http";
import { requireMotoristaApp } from "@/lib/motorista-app/guard";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const auth = await requireMotoristaApp(req, { requestId, rota: "navigator/settings" });
  if (!auth.ok) return auth.response;
  return okApp(
    {
      timezone: auth.ctx.organization.timezone,
      locale: auth.ctx.organization.locale,
      distance_unit: "km",
      features: FEATURES_N1,
    },
    { requestId },
  );
}
