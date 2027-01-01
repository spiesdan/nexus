// P4.2-04 (`p4204-v1`) — BFF same-origin do console. Sessão/Origin-CSRF/RBAC
// em cada handler (`autenticarConsole`), query/corpo estritos, Idempotency-Key
// obrigatória em mutação, envelope flat e headers no-store; 503 fail-closed.
import type { NextRequest } from "next/server";

import { executarRotaP4204 } from "@/lib/expedicao-bff/p4-2-04-http";
import {
  criarJornadaP4204,
  listarJornadasP4204,
} from "@/lib/expedicao-bff/p4-2-04-turnos";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest): Promise<Response> {
  return executarRotaP4204(
    req,
    { escopo: "expedicao:read", query: ["de", "ate", "motorista", "situacao", "limite", "cursor"] },
    (sessao, entrada) => listarJornadasP4204(sessao, entrada.query),
  );
}

export async function POST(req: NextRequest): Promise<Response> {
  return executarRotaP4204(
    req,
    { escopo: "expedicao:manage", mutacao: true, chavesCorpo: ["motorista_id", "inicio_em", "fim_em", "turno_id"] },
    (sessao, entrada) => criarJornadaP4204(sessao, entrada.body ?? {}, entrada.idem ?? ""),
  );
}
