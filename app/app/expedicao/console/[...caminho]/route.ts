/**
 * GET/HEAD /app/expedicao/console/[...caminho] — mesma porta do console Ember
 * para assets e rotas SPA (`/pedidos`, `/assets/app-<hash>.js`, etc.).
 * A validação recebe também os params decodificados para barrar travessia
 * mesmo quando o framework decodifica `%2e%2e`/`%2f` no segmento.
 */
import type { NextRequest } from "next/server";

import { tratarRequisicaoPortaConsoleEmber } from "@/lib/expedicao-bff/console-ember-porta";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Contexto = { params: Promise<{ caminho: string[] }> };

async function tratar(req: NextRequest, ctx: Contexto): Promise<Response> {
  const { caminho } = await ctx.params;
  return tratarRequisicaoPortaConsoleEmber(req, { caminho });
}

export async function GET(req: NextRequest, ctx: Contexto): Promise<Response> {
  return tratar(req, ctx);
}

export async function HEAD(req: NextRequest, ctx: Contexto): Promise<Response> {
  return tratar(req, ctx);
}

export async function POST(req: NextRequest, ctx: Contexto): Promise<Response> {
  return tratar(req, ctx);
}

export async function PUT(req: NextRequest, ctx: Contexto): Promise<Response> {
  return tratar(req, ctx);
}

export async function PATCH(req: NextRequest, ctx: Contexto): Promise<Response> {
  return tratar(req, ctx);
}

export async function DELETE(req: NextRequest, ctx: Contexto): Promise<Response> {
  return tratar(req, ctx);
}

export async function OPTIONS(req: NextRequest, ctx: Contexto): Promise<Response> {
  return tratar(req, ctx);
}
