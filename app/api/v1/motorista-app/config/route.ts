/**
 * GET /api/v1/motorista-app/config — configuração pública pré-login.
 *
 * Allowlist fechada no formato que o fork N1 consome (`maps`, `branding`,
 * `api_base`, `source`): sem secret/service key/anon key/IDs internos. A chave
 * browser do Google Maps é pública, mas restrita no console Google por HTTP
 * referrer e pela API Maps JavaScript; nunca vai embutida no bundle do app.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { marcaDaSaida } from "@/lib/branding/saida";
import { env } from "@/lib/env";
import { controladorDaInstalacao } from "@/lib/legal/controlador";
import { failApp, hashDeIp, ipDaRequisicao, okApp } from "@/lib/motorista-app/http";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const ip = ipDaRequisicao(req);
  const limite = await checkRateLimit(`motorista:config:${hashDeIp(ip)}`, 120, 60);
  if (!limite.allowed) {
    return failApp("rate_limited", "Muitas requisições. Tente de novo em instantes.", 429, {
      requestId,
      headers: { "Retry-After": "60" },
    });
  }

  const chave = env.MOTORISTA_APP_GOOGLE_MAPS_BROWSER_KEY.trim();
  const tiles = env.MOTORISTA_APP_TILES_URL.trim();
  const origemSeparada = env.MOTORISTA_APP_ORIGIN.trim();
  const marca = await marcaDaSaida(null);
  const baseLegal = env.NEXT_PUBLIC_APP_URL.replace(/\/+$/, "");
  const controller = controladorDaInstalacao();

  const res = okApp(
    {
      maps: {
        provider: chave ? "google" : "fallback",
        ...(chave ? { browser_key: chave } : {}),
        fallback_tiles: { light: tiles || null, dark: null },
      },
      branding: {
        name: marca.nome,
        logo_url: marca.logoUrl,
        primary: marca.accent,
      },
      controller,
      api_base: origemSeparada ? baseLegal : "",
      source: {
        url: env.MOTORISTA_APP_SOURCE_URL.trim() || "https://github.com/spiesdan/nexus-motorista",
        version: env.MOTORISTA_APP_VERSION.trim() || null,
        commit: env.MOTORISTA_APP_COMMIT.trim() || null,
      },
    },
    { requestId, headers: { "Cache-Control": "public, max-age=60" } },
  );
  // Config pública é cache curto; dados de motorista continuam no-store.
  res.headers.set("Cache-Control", "public, max-age=60");
  return res;
}
