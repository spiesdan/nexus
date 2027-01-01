// P4.2-04 (`p4204-v1`) — BFF same-origin do console. Sessão/Origin-CSRF/RBAC
// em cada handler (`autenticarConsole`), query/corpo estritos, Idempotency-Key
// obrigatória em mutação, envelope flat e headers no-store; 503 fail-closed.
import type { NextRequest } from "next/server";

import { executarRotaP4204 } from "@/lib/expedicao-bff/p4-2-04-http";
import {
  editarTurnoP4204,
  obterTurnoP4204,
} from "@/lib/expedicao-bff/p4-2-04-turnos";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Params): Promise<Response> {
  const { id } = await params;
  return executarRotaP4204(
    req,
    { escopo: "expedicao:read" },
    (sessao, entrada) => obterTurnoP4204(sessao, id),
  );
}

export async function PATCH(req: NextRequest, { params }: Params): Promise<Response> {
  const { id } = await params;
  return executarRotaP4204(
    req,
    { escopo: "expedicao:manage", mutacao: true, chavesCorpo: ["versao", "inicio_em", "fim_em", "titulo", "notas", "status"] },
    (sessao, entrada) => editarTurnoP4204(sessao, id, entrada.body ?? {}, entrada.idem ?? ""),
  );
}
