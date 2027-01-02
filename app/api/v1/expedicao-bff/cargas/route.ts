/**
 * GET /api/v1/expedicao-bff/cargas — lista de cargas do Nexus para o console
 * (Recorte 1 — Fase 1, SOMENTE LEITURA).
 *
 * Sessão de console (`expedicao:read`), tenant só de `sessao.organizationId`,
 * query estrita (`validacao` 422), período no fuso de São Paulo, ordem
 * `created_at desc, id desc`, teto de 200 linhas com total real
 * (`count: "exact"`), headers `no-store, private` + `Pragma` + `nosniff`.
 * Nenhum log de query/corpo/PII. Sem escrita/criação.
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
} from "@/lib/expedicao-bff/cargas-console";
import { autenticarConsole } from "@/lib/expedicao-bff/console-auth";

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
