/**
 * GET  /api/v1/expedicao-bff/cargas — lista de cargas do Nexus para o console
 * (Recorte 1 — Fase 1, SOMENTE LEITURA).
 * POST /api/v1/expedicao-bff/cargas — cria carga no schema Nexus (Recorte 2,
 * mesma regra de `POST /api/v1/shipments`: numeração por org, só pedido
 * embarcável, teto de 200, pedido já em outra carga recusado, destino e fila
 * de geocodificação, auditoria). `Idempotency-Key` + CSRF/Origin obrigatórios;
 * papel `agent+` (`expedicao:write`); corpo JSON estrito.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok } from "@/lib/api/wrappers";
import {
  CARGAS_CONSOLE_HEADERS,
  chavesDeQueryCargas,
  comHeadersCargasConsole,
  lerFiltrosCargasConsole,
  listarCargasConsole,
  respostaErroInternoCargas,
  respostaValidacaoCargas,
} from "@/lib/expedicao-bff/cargas-console";
import {
  cargaCreateEscritaSchema,
  criarCargaEscrita,
  validarIdempotencyKeyCargaEscrita,
} from "@/lib/expedicao-bff/cargas-escrita";
import {
  respostaPapelNegadoCargaEscrita,
  responderEscritaComIdempotencia,
  temQueryCargaEscrita,
} from "@/lib/expedicao-bff/cargas-escrita-http";
import { autenticarConsole } from "@/lib/expedicao-bff/console-auth";
import { lerJsonEstrito } from "@/lib/expedicao-bff/requisicao";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsole(req, {
    requestId,
    escopo: "expedicao:read",
    // O guard ainda rejeita header/parâmetro de tenant; a allowlist estrita da
    // query é aplicada abaixo (chave desconhecida/valor inválido → 422).
    permitirQuery: chavesDeQueryCargas(req),
  });
  if (!auth.ok) return comHeadersCargasConsole(auth.response);

  const leitura = lerFiltrosCargasConsole(req, requestId);
  if (!leitura.ok) return comHeadersCargasConsole(leitura.response);

  try {
    const lista = await listarCargasConsole({
      organizationId: auth.sessao.organizationId,
      filtros: leitura.filtros,
    });
    return comHeadersCargasConsole(
      ok(lista, {
        requestId,
        headers: { ...CARGAS_CONSOLE_HEADERS },
        meta: { gerado_em: new Date().toISOString() },
      }),
    );
  } catch {
    return comHeadersCargasConsole(respostaErroInternoCargas(requestId));
  }
}

export async function POST(req: NextRequest): Promise<Response> {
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
      "Criar carga exige perfil de operador ou gestor.",
    );
  }
  if (temQueryCargaEscrita(req)) {
    return comHeadersCargasConsole(respostaValidacaoCargas(requestId));
  }
  const idemInvalido = validarIdempotencyKeyCargaEscrita(req, requestId);
  if (idemInvalido) return comHeadersCargasConsole(idemInvalido);

  const leitura = await lerJsonEstrito(req, cargaCreateEscritaSchema, requestId, 32 * 1024);
  if (!leitura.ok) return comHeadersCargasConsole(leitura.response);
  const chave = (req.headers.get("idempotency-key") ?? "").trim();

  return responderEscritaComIdempotencia({
    requestId,
    organizationId: auth.sessao.organizationId,
    endpoint: "POST /api/v1/expedicao-bff/cargas",
    chave,
    payloadHash: { method: "POST", path: req.nextUrl.pathname, body: leitura.data },
    executar: async () => ({
      status: 201,
      data: await criarCargaEscrita({
        organizationId: auth.sessao.organizationId,
        usuarioId: auth.sessao.userId,
        entrada: leitura.data,
        requestId,
        rota: req.nextUrl.pathname,
      }),
    }),
  });
}
