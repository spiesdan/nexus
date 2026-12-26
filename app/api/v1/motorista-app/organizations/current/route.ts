/** GET /api/v1/motorista-app/organizations/current — organização do token. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { okApp } from "@/lib/motorista-app/http";
import { requireMotoristaApp } from "@/lib/motorista-app/guard";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const auth = await requireMotoristaApp(req, { requestId, rota: "organizations/current" });
  if (!auth.ok) return auth.response;
  const org = auth.ctx.organization;
  return okApp(
    { id: org.id, nome: org.nome, timezone: org.timezone, locale: org.locale },
    { requestId },
  );
}
