/**
 * POST /api/v1/expedicao/admin/impersonate — fechado de propósito (G2 P2+,
 * admin_console): impersonação de tenant não é exposta pelo BFF do console de
 * tenant (separação entre admin de sistema e admin de tenant). Qualquer
 * chamada responde 403 JSON `no-store`, sem ler corpo, sem escrita e sem
 * revelar dados de outra organização.
 */
import { randomUUID } from "node:crypto";

import { negadoAdmin } from "../_shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(): Promise<Response> {
  return negadoAdmin(randomUUID());
}
