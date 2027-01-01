import { marcaDaSaida } from "@/lib/branding/saida";
import {
  comprovantePinP4208Valido,
  lerCookieP4208,
  montarSetCookieComprovanteP4208,
  P4208_COOKIE_COMPROVANTE,
} from "@/lib/expedicao-bff/p4-2-08-cookie";
import {
  P4208IndisponivelError,
  P4208MuitasRequisicoesError,
} from "@/lib/expedicao-bff/p4-2-08-erros";
import { resolverFontePublica } from "@/lib/expedicao-bff/fonte-publica";
import {
  HEADERS_HTML_PUBLICO,
  paginaIndisponivelPublica,
  paginaMuitasTentativasPublica,
  paginaTrackingNaoEncontradaPublica,
  paginaTrackingPublica,
} from "@/lib/expedicao-bff/publico-html";
import { rotuloStatusPublico } from "@/lib/expedicao-bff/publico-texto";
import {
  consumirLimitePublico,
  consultarTrackingPublico,
  verificarPinTrackingPublico,
} from "@/lib/expedicao-bff/publico";
import { controladorDaInstalacao } from "@/lib/legal/controlador";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Marcador INTERNO de requisição: o proxy já consumiu o rate limit de GET
 * (`limitarPublicoGet`, mesmos buckets) antes de renderizar. O proxy apaga
 * qualquer valor vindo do cliente e só grava `"1"` depois de consumir, então
 * o handler não conta duas vezes quando atrás do proxy e ainda limita quando
 * chamado direto.
 */
const MARCADOR_LIMITE_PROXY = "x-expedicao-rate-get";
const FORM_MAX_BYTES = 2 * 1024;
const PIN_MAX = 64;

function naoEncontrado(): Response {
  // 404 uniforme do tracking (com o form de PIN, idêntico para todos os
  // motivos; nunca revela se o link existe ou exige PIN — C-03).
  return new Response(paginaTrackingNaoEncontradaPublica(), {
    status: 404,
    headers: HEADERS_HTML_PUBLICO,
  });
}

function indisponivel(): Response {
  return new Response(paginaIndisponivelPublica(), {
    status: 503,
    headers: HEADERS_HTML_PUBLICO,
  });
}

function muitasRequisicoes(retryAfterSec: number): Response {
  return new Response(paginaMuitasTentativasPublica(retryAfterSec), {
    status: 429,
    headers: {
      ...HEADERS_HTML_PUBLICO,
      "retry-after": String(Math.max(1, Math.trunc(retryAfterSec))),
    },
  });
}

function textoPublico(texto: string, status: number): Response {
  return new Response(texto, {
    status,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "private, no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
    },
  });
}

function lerTokenDaQuery(req: Request): string | null {
  try {
    return new URL(req.url, "http://interno.invalid").searchParams.get("token");
  } catch {
    return null;
  }
}

/**
 * GET /public/tracking/:numero?token=... — acompanhamento público da carga.
 *
 * Route handler (e não page.tsx) de propósito: o App Router embute a URL
 * canônica no payload RSC, e o token na query vazaria 2× no corpo. Aqui a
 * resposta é só o HTML estático montado no servidor, sem payload de voo.
 *
 * P4.2-08 (`p4208-v1`): a consulta vai primeiro à zona (`consultar` assinado
 * com HMAC `X-Expedicao-P4208` + `ip_hmac`, com o `comprovante_pin` do cookie
 * HttpOnly quando houver); a allowlist pública §4.2 é revalidada no BFF. O
 * legado Supabase (G2) só responde com a organização DESLIGADA na zona
 * (nunca após 404 uniforme de link expirado/revogado/PIN errado com a flag
 * ligada). Token errado/ausente/número inexistente/PIN ausente ou errado/
 * módulo desligado caem no MESMO 404 uniforme; 429 (`Retry-After`) e 503
 * fail-closed propagam sem fallback.
 */
export async function GET(
  req: Request,
  ctx: { params: Promise<{ numero: string }> },
): Promise<Response> {
  try {
    const { numero } = await ctx.params;

    // 1ª camada de rate limit também no handler (global GET 5000/min +
    // credencial número 60/min + IP 120/min). Atrás do proxy os mesmos
    // buckets já foram consumidos — o marcador interno evita contar 2×.
    if (req.headers.get(MARCADOR_LIMITE_PROXY) !== "1") {
      const limite = await consumirLimitePublico(req.headers, "tracking_get", 120, 60, numero);
      if (!limite.permitido) return muitasRequisicoes(limite.retryAfterSec);
    }

    const token = lerTokenDaQuery(req);
    const comprovantePin = lerCookieP4208(req, P4208_COOKIE_COMPROVANTE);

    let tracking = null;
    try {
      tracking = await consultarTrackingPublico({
        numero,
        token,
        comprovantePin,
        headers: req.headers,
      });
    } catch (erro) {
      if (erro instanceof P4208MuitasRequisicoesError) {
        return muitasRequisicoes(erro.retryAfterSec);
      }
      if (erro instanceof P4208IndisponivelError) {
        return indisponivel();
      }
      tracking = null;
    }
    if (!tracking) return naoEncontrado();
    // D-9: status fora do vocabulário público fechado nunca é ecoado nem vira
    // rótulo; responde o MESMO 404 uniforme (nunca revela o valor cru).
    const trackingBruto = tracking as { status?: unknown; status_rotulo?: unknown };
    if (!rotuloStatusPublico(trackingBruto.status, trackingBruto.status_rotulo)) {
      return naoEncontrado();
    }

    const marca = await marcaDaSaida(null);
    const marcaNome =
      typeof tracking.marca?.nome === "string" && tracking.marca.nome.trim().length > 0
        ? tracking.marca.nome
        : marca.nome;
    const fonte = resolverFontePublica(process.env);
    const controlador = controladorDaInstalacao();
    const html = paginaTrackingPublica({
      tracking,
      marcaNome,
      fonte,
      controlador,
    });
    return new Response(html, { status: 200, headers: HEADERS_HTML_PUBLICO });
  } catch {
    return naoEncontrado();
  }
}

/**
 * POST /public/tracking/:numero?token=... — form HTML sem JavaScript
 * (`application/x-www-form-urlencoded`, campo `pin`; D-9/ADV-PUB-07: página
 * estática sem `<script>`).
 *
 * O `<form method="post">` com `action=""` posta no próprio URL, então o
 * `?token=` continua na query e nunca precisa entrar em ação/input do HTML.
 * O PIN vai para `verificarPinTrackingPublico` (zona com HMAC + `ip_hmac`;
 * legado G2 só com a org desligada, mesma trava do GET). Sucesso → cookie
 * `comprovante_pin` (HttpOnly/Secure/SameSite=Lax/Path=/public/tracking,
 * TTL ≤ 10 min) + **303 See Other** de volta para o GET do mesmo link (PRG,
 * sem corpo na resposta). PIN errado/ausente/malformado/link inválido → o
 * MESMO 404 uniforme do GET; 429 com `Retry-After` e 503 fail-closed
 * propagam sem fallback. Nada de token/PIN em log.
 */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ numero: string }> },
): Promise<Response> {
  try {
    const { numero } = await ctx.params;
    const limite = await consumirLimitePublico(req.headers, "tracking_verify", 10, 60, numero);
    if (!limite.permitido) return muitasRequisicoes(limite.retryAfterSec);

    const tipo = (req.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
    if (tipo !== "application/x-www-form-urlencoded") {
      return textoPublico("Tipo de conteúdo não suportado.", 415);
    }
    let corpo: string;
    try {
      const bytes = await req.arrayBuffer();
      if (bytes.byteLength > FORM_MAX_BYTES) return textoPublico("Dados enviados são grandes demais.", 413);
      corpo = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      return textoPublico("Não foi possível enviar os dados. Tente novamente.", 400);
    }
    // D-9 (Design): PIN ausente/malformado/errado → MESMO 404 uniforme do
    // GET (nunca 422 no caminho do form). O PIN cru segue para o helper, que
    // só o envia à zona se casar `^\d{6}$` (C-03) e cai no 404 uniforme.
    const pin = (new URLSearchParams(corpo).get("pin") ?? "").trim().slice(0, PIN_MAX + 32);

    const token = lerTokenDaQuery(req);
    let resultado: { numero: string; comprovantePin?: string; expiraEm?: string } | null = null;
    try {
      resultado = await verificarPinTrackingPublico({
        numero,
        pin,
        token,
        headers: req.headers,
      });
    } catch (erro) {
      if (erro instanceof P4208MuitasRequisicoesError) {
        return muitasRequisicoes(erro.retryAfterSec);
      }
      if (erro instanceof P4208IndisponivelError) {
        return indisponivel();
      }
      resultado = null;
    }
    if (!resultado) return naoEncontrado();

    const headers = new Headers();
    headers.set("cache-control", "private, no-store");
    headers.set("referrer-policy", "no-referrer");
    headers.set("x-content-type-options", "nosniff");
    if (comprovantePinP4208Valido(resultado.comprovantePin)) {
      headers.set(
        "set-cookie",
        montarSetCookieComprovanteP4208(resultado.comprovantePin, resultado.expiraEm),
      );
    }
    const tokenDestino =
      typeof token === "string" && token.length > 0 && token.length <= 512 ? token : null;
    const destino =
      `/public/tracking/${encodeURIComponent(resultado.numero)}` +
      (tokenDestino !== null ? `?token=${encodeURIComponent(tokenDestino)}` : "");
    headers.set("location", destino);
    return new Response(null, { status: 303, headers });
  } catch {
    return naoEncontrado();
  }
}
