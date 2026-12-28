import { marcaDaSaida } from "@/lib/branding/saida";
import { resolverFontePublica } from "@/lib/expedicao-bff/fonte-publica";
import {
  HEADERS_HTML_PUBLICO,
  paginaNaoEncontradaPublica,
  paginaTrackingPublica,
} from "@/lib/expedicao-bff/publico-html";
import { consultarTrackingPublico } from "@/lib/expedicao-bff/publico";
import { controladorDaInstalacao } from "@/lib/legal/controlador";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function naoEncontrado(): Response {
  return new Response(paginaNaoEncontradaPublica(), {
    status: 404,
    headers: HEADERS_HTML_PUBLICO,
  });
}

/**
 * GET /public/tracking/:numero?token=... — acompanhamento público da carga.
 *
 * Route handler (e não page.tsx) de propósito: o App Router embute a URL
 * canônica no payload RSC, e o token na query vazaria 2× no corpo. Aqui a
 * resposta é só o HTML estático montado no servidor, sem payload de voo.
 * Token errado/ausente/número inexistente/erro caem no MESMO 404 uniforme,
 * que não depende de número, token nem motivo (ADV-PUB-01/06/08).
 */
export async function GET(
  req: Request,
  ctx: { params: Promise<{ numero: string }> },
): Promise<Response> {
  try {
    const { numero } = await ctx.params;
    let token: string | null = null;
    try {
      token = new URL(req.url, "http://interno.invalid").searchParams.get("token");
    } catch {
      token = null;
    }

    let tracking = null;
    try {
      tracking = await consultarTrackingPublico({ numero, token });
    } catch {
      tracking = null;
    }
    if (!tracking) return naoEncontrado();

    const marca = await marcaDaSaida(null);
    const fonte = resolverFontePublica(process.env);
    const controlador = controladorDaInstalacao();
    const html = paginaTrackingPublica({
      tracking,
      marcaNome: marca.nome,
      fonte,
      controlador,
    });
    return new Response(html, { status: 200, headers: HEADERS_HTML_PUBLICO });
  } catch {
    return naoEncontrado();
  }
}
