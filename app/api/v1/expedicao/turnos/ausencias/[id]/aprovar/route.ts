// P4.2-04 (`p4204-v1`) — BFF same-origin do console. Sessão/Origin-CSRF/RBAC
// em cada handler (`autenticarConsole`), query/corpo estritos, Idempotency-Key
// obrigatória em mutação, envelope flat e headers no-store; 503 fail-closed.
import type { NextRequest } from "next/server";

import { executarRotaP4204 } from "@/lib/expedicao-bff/p4-2-04-http";
import {
  aprovarAusenciaP4204,
} from "@/lib/expedicao-bff/p4-2-04-turnos";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params): Promise<Response> {
  const { id } = await params;
  return executarRotaP4204(
    req,
    { escopo: "expedicao:manage", mutacao: true, chavesCorpo: [], vazioPermitido: true },
    (sessao, entrada) => aprovarAusenciaP4204(sessao, id, entrada.idem ?? ""),
  );
}
