/**
 * GET /api/v1/expedicao-bff/commercial-orders — lista de pedidos comercial do
 * Nexus para o console (Fase 1, somente leitura).
 *
 * Sessão de console (`expedicao:read`), tenant só de `sessao.organizationId`,
 * query estrita (`validacao`), período no fuso da organização (`organizations.timezone`,
 * default `America/Sao_Paulo`, devolvido em `data.fuso_horario`), ordem `numero`
 * desc, teto de 200 linhas com total real (`count: "exact"`), headers
 * `no-store, private` + `Pragma` + `nosniff`. Nenhum log de query/corpo/PII.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok } from "@/lib/api/wrappers";
import { autenticarConsole } from "@/lib/expedicao-bff/console-auth";
import {
  chavesDeQueryPedidos,
  comHeadersPedidosConsole,
  lerFiltrosPedidosConsole,
  listarPedidosConsole,
  PEDIDOS_CONSOLE_HEADERS,
  respostaErroInternoPedidos,
} from "@/lib/expedicao-bff/pedidos-console";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsole(req, {
    requestId,
    escopo: "expedicao:read",
    // O guard ainda rejeita header de tenant; a allowlist estrita da query é
    // aplicada abaixo (chave desconhecida/de tenant → 422 `validacao`).
    permitirQuery: chavesDeQueryPedidos(req),
  });
  if (!auth.ok) return comHeadersPedidosConsole(auth.response);

  const leitura = lerFiltrosPedidosConsole(req, requestId);
  if (!leitura.ok) return comHeadersPedidosConsole(leitura.response);

  try {
    const lista = await listarPedidosConsole({
      organizationId: auth.sessao.organizationId,
      filtros: leitura.filtros,
    });
    return comHeadersPedidosConsole(
      ok(lista, {
        requestId,
        headers: { ...PEDIDOS_CONSOLE_HEADERS },
        meta: { gerado_em: new Date().toISOString() },
      }),
    );
  } catch {
    return comHeadersPedidosConsole(respostaErroInternoPedidos(requestId));
  }
}
