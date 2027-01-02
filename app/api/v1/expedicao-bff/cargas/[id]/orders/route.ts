/**
 * GET  /api/v1/expedicao-bff/cargas/[id]/orders — pedidos elegíveis que ainda
 * podem entrar na carga em montagem (mesma régua de
 * `GET /api/v1/shipments/:id/orders`).
 * POST /api/v1/expedicao-bff/cargas/[id]/orders — adiciona pedidos à carga em
 * montagem (teto de 200 na carga inteira, só embarcável, não já em outra
 * carga, numeração contínua, destino/fila, auditoria). `Idempotency-Key` +
 * CSRF/Origin (`expedicao:write`), corpo JSON estrito.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { ok } from "@/lib/api/wrappers";
import {
  CARGAS_CONSOLE_HEADERS,
  chavesDeQueryCargas,
  comHeadersCargasConsole,
  respostaValidacaoCargas,
} from "@/lib/expedicao-bff/cargas-console";
import {
  adicionarPedidosCargaEscrita,
  cargaAdicionarPedidosEscritaSchema,
  listarPedidosElegiveisCargaEscrita,
  responderErroCargaEscrita,
  validarIdempotencyKeyCargaEscrita,
} from "@/lib/expedicao-bff/cargas-escrita";
import {
  respostaPapelNegadoCargaEscrita,
  responderEscritaComIdempotencia,
  temQueryCargaEscrita,
} from "@/lib/expedicao-bff/cargas-escrita-http";
import { autenticarConsole } from "@/lib/expedicao-bff/console-auth";
import { lerJsonEstrito } from "@/lib/expedicao-bff/requisicao";
import { STATUS_EMBARCAVEIS } from "@/lib/schemas/expedicao";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const QUERY_KEYS = new Set(["pagina", "limite", "busca", "status"]);

const querySchema = z
  .object({
    pagina: z.coerce.number().int().min(1).default(1),
    limite: z.coerce.number().int().min(1).max(200).default(50),
    busca: z.string().trim().max(120).optional(),
    status: z.enum([...STATUS_EMBARCAVEIS]).optional(),
  })
  .strict();

type Params = { params: Promise<{ id: string }> };

function lerQueryPedidos(req: NextRequest): z.infer<typeof querySchema> | null {
  const params = req.nextUrl.searchParams;
  const bruto: Record<string, string> = {};
  for (const chave of params.keys()) {
    if (!QUERY_KEYS.has(chave)) return null;
    if (params.getAll(chave).length > 1) return null;
    bruto[chave] = params.get(chave) ?? "";
  }
  const parsed = querySchema.safeParse(bruto);
  return parsed.success ? parsed.data : null;
}

export async function GET(req: NextRequest, ctx: Params): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsole(req, {
    requestId,
    escopo: "expedicao:read",
    permitirQuery: chavesDeQueryCargas(req),
  });
  if (!auth.ok) return comHeadersCargasConsole(auth.response);

  const filtros = lerQueryPedidos(req);
  if (!filtros) return comHeadersCargasConsole(respostaValidacaoCargas(requestId));
  const { id } = await ctx.params;
  try {
    const resultado = await listarPedidosElegiveisCargaEscrita({
      organizationId: auth.sessao.organizationId,
      cargaId: id,
      filtros,
    });
    return comHeadersCargasConsole(
      ok(resultado, { requestId, headers: { ...CARGAS_CONSOLE_HEADERS } }),
    );
  } catch (erro) {
    return comHeadersCargasConsole(responderErroCargaEscrita(erro, requestId));
  }
}

export async function POST(req: NextRequest, ctx: Params): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsole(req, {
    requestId,
    escopo: "expedicao:write",
    permitirQuery: chavesDeQueryCargas(req),
  });
  if (!auth.ok) return comHeadersCargasConsole(auth.response);
  if (auth.sessao.papel !== "agent" && auth.sessao.papel !== "manager") {
    return respostaPapelNegadoCargaEscrita(
      requestId,
      "Adicionar pedidos exige perfil de operador ou gestor.",
    );
  }
  if (temQueryCargaEscrita(req)) {
    return comHeadersCargasConsole(respostaValidacaoCargas(requestId));
  }
  const idemInvalido = validarIdempotencyKeyCargaEscrita(req, requestId);
  if (idemInvalido) return comHeadersCargasConsole(idemInvalido);

  const leitura = await lerJsonEstrito(req, cargaAdicionarPedidosEscritaSchema, requestId, 32 * 1024);
  if (!leitura.ok) return comHeadersCargasConsole(leitura.response);
  const chave = (req.headers.get("idempotency-key") ?? "").trim();
  const { id } = await ctx.params;

  return responderEscritaComIdempotencia({
    requestId,
    organizationId: auth.sessao.organizationId,
    endpoint: "POST /api/v1/expedicao-bff/cargas/:id/orders",
    chave,
    payloadHash: { method: "POST", path: req.nextUrl.pathname, body: leitura.data },
    executar: async () => ({
      status: 201,
      data: await adicionarPedidosCargaEscrita({
        organizationId: auth.sessao.organizationId,
        usuarioId: auth.sessao.userId,
        cargaId: id,
        orderIds: leitura.data.order_ids,
        requestId,
        rota: req.nextUrl.pathname,
      }),
    }),
  });
}
