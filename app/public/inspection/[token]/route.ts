import { marcaDaSaida } from "@/lib/branding/saida";
import { resolverFontePublica } from "@/lib/expedicao-bff/fonte-publica";
import {
  HEADERS_HTML_PUBLICO,
  paginaInspecaoPublica,
  paginaNaoEncontradaPublica,
} from "@/lib/expedicao-bff/publico-html";
import { consultarInspecaoPublica } from "@/lib/expedicao-bff/publico";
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
 * GET /public/inspection/:token?org=... — inspeção pública pelo token forte.
 *
 * Route handler (e não page.tsx) de propósito: o token vai no path e o App
 * Router o refletiria no payload RSC do corpo. Aqui a resposta é HTML estático
 * sem payload de voo; o token só alimenta o helper, nunca o HTML. `?org=`
 * continua repassado para o helper conferir o contexto (ADV-PUB-03). Token
 * fraco/desconhecido/expirado/de outro contexto/erro → MESMO 404 uniforme,
 * que não contém token, org nem URL de storage privado.
 */
export async function GET(
  req: Request,
  ctx: { params: Promise<{ token: string }> },
): Promise<Response> {
  try {
    const { token } = await ctx.params;
    let org: string | null = null;
    try {
      org = new URL(req.url, "http://interno.invalid").searchParams.get("org");
    } catch {
      org = null;
    }

    let inspecao = null;
    try {
      inspecao = await consultarInspecaoPublica({ token, org });
    } catch {
      inspecao = null;
    }
    if (!inspecao) return naoEncontrado();

    const marca = await marcaDaSaida(null);
    const fonte = resolverFontePublica(process.env);
    const controlador = controladorDaInstalacao();
    const html = paginaInspecaoPublica({
      inspecao,
      marcaNome: marca.nome,
      fonte,
      controlador,
    });
    return new Response(html, { status: 200, headers: HEADERS_HTML_PUBLICO });
  } catch {
    return naoEncontrado();
  }
}
