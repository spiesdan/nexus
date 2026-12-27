import type { NextRequest } from "next/server";

import { executarPublicacaoConsole } from "@/lib/expedicao-bff/console-publicacao";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  return executarPublicacaoConsole(req, ctx, "despachar");
}
