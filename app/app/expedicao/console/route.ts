/**
 * GET/HEAD /app/expedicao/console — porta do console Ember no host do Nexus
 * (mesma origem). Flag + allowlist + sessão Nexus viva + sessão opaca + proxy
 * interno para `http://expedicao-console:4200` (rede `expedicao-bff`).
 *
 * Só GET/HEAD; qualquer outro método → 405. A regra completa, CSP e limites
 * moram em `lib/expedicao-bff/console-ember-porta.ts`.
 */
import type { NextRequest } from "next/server";

import { tratarRequisicaoPortaConsoleEmber } from "@/lib/expedicao-bff/console-ember-porta";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest): Promise<Response> {
  return tratarRequisicaoPortaConsoleEmber(req);
}

export async function HEAD(req: NextRequest): Promise<Response> {
  return tratarRequisicaoPortaConsoleEmber(req);
}

export async function POST(req: NextRequest): Promise<Response> {
  return tratarRequisicaoPortaConsoleEmber(req);
}

export async function PUT(req: NextRequest): Promise<Response> {
  return tratarRequisicaoPortaConsoleEmber(req);
}

export async function PATCH(req: NextRequest): Promise<Response> {
  return tratarRequisicaoPortaConsoleEmber(req);
}

export async function DELETE(req: NextRequest): Promise<Response> {
  return tratarRequisicaoPortaConsoleEmber(req);
}

export async function OPTIONS(req: NextRequest): Promise<Response> {
  return tratarRequisicaoPortaConsoleEmber(req);
}
