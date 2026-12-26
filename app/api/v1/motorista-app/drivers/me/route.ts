/** GET /api/v1/motorista-app/drivers/me — perfil do motorista do token. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { okApp } from "@/lib/motorista-app/http";
import { requireMotoristaApp } from "@/lib/motorista-app/guard";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const auth = await requireMotoristaApp(req, { requestId, rota: "drivers/me" });
  if (!auth.ok) return auth.response;
  const ctx = auth.ctx;

  return okApp(
    {
      id: ctx.driver.id,
      nome: ctx.driver.nome,
      telefone: ctx.driver.telefone,
      user_id: ctx.userId,
      organization: {
        id: ctx.organization.id,
        nome: ctx.organization.nome,
        timezone: ctx.organization.timezone,
        locale: ctx.organization.locale,
      },
      role: "motorista",
    },
    { requestId },
  );
}
