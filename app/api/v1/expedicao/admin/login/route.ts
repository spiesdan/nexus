/**
 * POST /api/v1/expedicao/admin/login — fechado de propósito (G2 P2+,
 * admin_console): o login do console interno da zona vive no admin de sistema
 * da zona (2FA + IP allowlist), nunca no BFF de tenant. Qualquer chamada
 * responde 403 JSON `no-store`, sem ler corpo, sem emitir token e sem revelar
 * se um e-mail existe.
 */
import { randomUUID } from "node:crypto";

import { negadoAdmin } from "../_shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(): Promise<Response> {
  return negadoAdmin(randomUUID());
}
