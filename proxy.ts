import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { cookieSecure } from "@/lib/supabase/cookie-secure";
import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { isPublicPath } from "@/lib/auth/public-paths";
import { limitarOrcamentoPublico } from "@/lib/comercial/orcamento-limite";
import {
  limitarPublicoGet,
  type RotaPublicaGet,
} from "@/lib/http/limite-publico-expedicao";
import {
  ehTokenV1,
  pepperDoOrcamentoInvalido,
  segredoInternoCurto,
} from "@/lib/comercial/pepper-config";
import { BILLING_GATE_ALLOWLIST } from "@/lib/billing/gate";
import { lerConfiguracaoBilling } from "@/lib/billing/config";
import {
  verifyImpersonateCookieEdge,
  IMPERSONATE_COOKIE_NAME_EDGE,
} from "@/lib/impersonate/cookie-edge";

const COOKIE_NAME = "sb-nexus-auth";

const ROTAS_PUBLICAS_GET: ReadonlyArray<{ readonly padrao: RegExp; readonly rota: RotaPublicaGet }> = [
  // O GET do tracking tem o rate em ponto ÚNICO no próprio handler
  // (`consumirLimitePublico(..., "tracking_get", ...)`, mesmos buckets
  // `exp:publico:get:...`): nada de marcador/header de confiança entre proxy e
  // handler (B-01). A inspeção continua limitada aqui no proxy.
  { padrao: /^\/public\/inspection\/[^/]+$/, rota: "inspection_get" },
];

function rotaPublicaGetDaPagina(pathname: string): RotaPublicaGet | null {
  return ROTAS_PUBLICAS_GET.find(({ padrao }) => padrao.test(pathname))?.rota ?? null;
}

function credencialDaRotaPublica(pathname: string): string {
  const bruto = pathname.split("/")[3] ?? "";
  try {
    return decodeURIComponent(bruto);
  } catch {
    return bruto;
  }
}

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  // G2 (uniformidade/marcadores): `x-pathname` é só de REQUISIÇÃO, para os
  // Server Components (onboarding, `/app`, `/admin`, gate de cobrança). Não vai
  // para a resposta: ecoaria número/token/id em 200/403/404 e quebraria a
  // uniformidade entre recurso existente e inexistente de outra company.
  request.headers.set("x-pathname", pathname);
  // Saneamento (B-01): nenhum header de marcador de rate limit é aceito do
  // cliente. O handler do tracking não lê header algum para pular o limite.
  request.headers.delete("x-expedicao-rate-get");
  const requestId = request.headers.get("x-request-id") ?? crypto.randomUUID();

  // SEG-1401-01: os GETs públicos da Expedição consultam a zona/banco a cada
  // tentativa, então passam por rate limit (global + por número/token + por
  // IP via ipDoCliente) ANTES de renderizar. 429 mantém os mesmos headers e
  // Retry-After; os POSTs (verify/resposta) e o GET do tracking (ponto único
  // no handler, B-01) têm o limitador na própria rota.
  if (isPublicPath(pathname) && pathname.startsWith("/public/")) {
    const metodo = request.method.toUpperCase();
    if (metodo === "GET" || metodo === "HEAD") {
      const rotaPublica = rotaPublicaGetDaPagina(pathname);
      if (rotaPublica) {
        const credencial = credencialDaRotaPublica(pathname);
        const retryAfter = await limitarPublicoGet(request.headers, {
          rota: rotaPublica,
          credencial,
        });
        if (retryAfter !== null) {
          return new NextResponse("Muitas tentativas. Tente novamente em instantes.", {
            status: 429,
            headers: {
              "content-type": "text/plain; charset=utf-8",
              "cache-control": "private, no-store",
              "referrer-policy": "no-referrer",
              "x-content-type-options": "nosniff",
              "retry-after": String(retryAfter),
              "x-request-id": requestId,
            },
          });
        }
      }
    }
  }

  const response = NextResponse.next({ request: { headers: request.headers } });

  // Inject X-Request-Id for downstream correlation (audit log, error wrappers).
  response.headers.set("x-request-id", requestId);

  // EPIC-11: in dev we route by path (`/admin/*`); in prod the
  // `admin.nexus.com` sub-domain is mapped via Vercel rewrites to the same
  // `/admin/*` paths. The host-based branch below stays a NOOP today and only
  // exists as documentation of the intended deploy topology.
  const host = request.headers.get("host") ?? "";
  const isAdminSurface = host.startsWith("admin.") || pathname.startsWith("/admin");

  // LINK PÚBLICO DO ORÇAMENTO: limite antes de qualquer render. A página não
  // consegue responder 429 por si; o proxy consegue, e cobre página e PDF.
  if (pathname.startsWith("/o/")) {
    // FAIL-CLOSED ESCOPADO: pepper explícito curto não entra em HMAC. O app
    // sobe, mas o link público responde 503; o operador corrige a env.
    // O v1 também falha fechado quando o INTERNAL_SECRET é curto — só ele,
    // porque o código curto não depende desse segredo.
    const tokenDoPath = pathname.split("/")[2] ?? "";
    if (pepperDoOrcamentoInvalido() || (ehTokenV1(tokenDoPath) && segredoInternoCurto())) {
      return new NextResponse(
        '<!doctype html><meta charset="utf-8"><title>Indisponível</title><p>Este link está temporariamente indisponível. Tente mais tarde ou peça um novo link.</p>',
        {
          status: 503,
          headers: {
            "content-type": "text/html; charset=utf-8",
            "cache-control": "private, no-store",
            "referrer-policy": "no-referrer",
            "x-request-id": requestId,
          },
        },
      );
    }
    const retryAfter = await limitarOrcamentoPublico(
      request.headers,
      pathname.endsWith("/pdf") ? "pdf" : "pagina",
    );
    if (retryAfter !== null) {
      return new NextResponse(
        '<!doctype html><meta charset="utf-8"><title>Muitas tentativas</title><p>Muitas tentativas. Tente em alguns minutos.</p>',
        {
          status: 429,
          headers: {
            "content-type": "text/html; charset=utf-8",
            "retry-after": String(retryAfter),
            "cache-control": "private, no-store",
            "referrer-policy": "no-referrer",
            "x-request-id": requestId,
          },
        },
      );
    }
    response.headers.set("referrer-policy", "no-referrer");
    response.headers.set("cache-control", "private, no-store");
    return response;
  }

  // APP MOTORISTA: same-origin é o padrão (zero CORS, zero OPTIONS permissivo).
  // Origem separada é opt-in por MOTORISTA_APP_ORIGIN (igualdade exata, sem
  // wildcard, sem credenciais, Vary: Origin); qualquer outra origem não recebe
  // cabeçalho CORS.
  if (
    pathname.startsWith("/api/v1/motorista-app/") ||
    pathname.startsWith("/api/v1/expedicao/motorista-app/")
  ) {
    const origem = request.headers.get("origin");
    const permitida = env.MOTORISTA_APP_ORIGIN.trim();
    if (origem && permitida && origem === permitida) {
      response.headers.set("Access-Control-Allow-Origin", origem);
      response.headers.set("Vary", "Origin");
      if (request.method === "OPTIONS") {
        const preflight = new NextResponse(null, {
          status: 204,
          headers: {
            "Access-Control-Allow-Origin": origem,
            "Access-Control-Allow-Methods": "GET, POST, PATCH, OPTIONS",
            "Access-Control-Allow-Headers":
              "Authorization, Content-Type, Idempotency-Key, X-Request-Id",
            "Access-Control-Max-Age": "600",
            "Cache-Control": "no-store",
            Vary: "Origin",
            "X-Request-Id": requestId,
          },
        });
        return preflight;
      }
    } else if (request.method === "OPTIONS") {
      return new NextResponse(null, {
        status: 405,
        headers: { "Cache-Control": "no-store", "X-Request-Id": requestId },
      });
    }
  }

  if (isPublicPath(pathname)) {
    // PÁGINAS PÚBLICAS DA EXPEDIÇÃO (ADV-PUB-01..08, ADV-PUB-P01): tracking e
    // inspeção carregam token/PIN na URL. Nada de cache intermediário e nenhum
    // Referer vaza o token para terceiros. Os cabeçalhos valem também para o
    // 404 uniforme (token errado e número inexistente respondem igual).
    if (pathname.startsWith("/public/")) {
      response.headers.set("referrer-policy", "no-referrer");
      response.headers.set("cache-control", "private, no-store");
    }
    return response;
  }

  const supabase = createServerClient(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet: { name: string; value: string; options: CookieOptions }[]) {
          cookiesToSet.forEach(({ name, value, options }) => {
            request.cookies.set(name, value);
            response.cookies.set(name, value, options);
          });
        },
      },
      cookieOptions: {
        name: COOKIE_NAME,
        // O middleware TAMBÉM grava o cookie — e era ele que o rebaixava a
        // cookie de sessão a cada refresh: `getUser()` renova o token e chama
        // `setAll`, que reescrevia o cookie com estas opções, sem `maxAge`.
        // Resultado: a pessoa entrava, atualizava a página e, ao fechar o app,
        // caía no login de novo. As três cópias (proxy, server, browser)
        // precisam carregar o mesmo prazo.
        maxAge: 60 * 60 * 24 * 30,
        sameSite: "strict",
        httpOnly: true,
        secure: cookieSecure(),
        path: "/",
      },
    },
  );

  // Validate JWT server-side (NEVER use getSession on backend per CLAUDE.md).
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    // API routes must respond with JSON envelope (contract: {error:{code,message}})
    // — never redirect HTML to JSON consumers. UI routes redirect to /login as before.
    if (pathname.startsWith("/api/")) {
      return new NextResponse(
        JSON.stringify({
          error: {
            code: "unauthenticated",
            message: "Authentication required",
          },
        }),
        {
          status: 401,
          headers: {
            "content-type": "application/json",
            "x-request-id": requestId,
          },
        },
      );
    }
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("next", pathname + search);
    return NextResponse.redirect(loginUrl);
  }

  // EPIC-11 S-11.07: validate impersonate cookie on /app/* paths. Middleware
  // runs in Edge — no DB access, only HMAC + expiry. On any failure we delete
  // the cookie (defence-in-depth) and let the request continue (the layout
  // re-checks server-side; downstream code that depends on the cookie will
  // simply see no impersonation in effect).
  if (pathname.startsWith("/app")) {
    const impCookie = request.cookies.get(IMPERSONATE_COOKIE_NAME_EDGE)?.value;
    if (impCookie) {
      const result = await verifyImpersonateCookieEdge(
        impCookie,
        env.IMPERSONATE_COOKIE_SECRET ?? "",
      );
      if (!result.valid) {
        console.warn(
          `[middleware] impersonate cookie invalid (${result.reason ?? "unknown"}) — clearing`,
        );
        response.cookies.delete(IMPERSONATE_COOKIE_NAME_EDGE);
      }
    }
  }

  // Gate de cobrança no EDGE para /app/* E /api/v1/*: `/app` sozinho deixava
  // as APIs de um tenant suspenso operando (há handler com service role que não
  // chama requireRole). Deny-by-default com allowlist EXATA; kill-switch sem
  // escrita. Webhooks/crons já voltaram no isPublicPath acima.
  const caminhoGateado = pathname.startsWith("/app") || pathname.startsWith("/api/v1/");
  if (
    caminhoGateado &&
    !BILLING_GATE_ALLOWLIST.includes(pathname) &&
    lerConfiguracaoBilling().killSwitchGate
  ) {
    const orgCookie = request.cookies.get("active_org")?.value;
    if (orgCookie) {
      const { data: suspenso } = await supabase.rpc("fn_billing_gate_bloqueia", {
        p_org: orgCookie,
      });
      if (suspenso) {
        // API responde no envelope canônico; UI redireciona.
        if (pathname.startsWith("/api/")) {
          return new NextResponse(
            JSON.stringify({
              error: {
                code: "tenant_suspended",
                message: "Assinatura vencida. Regularize o pagamento.",
              },
            }),
            {
              status: 403,
              headers: { "content-type": "application/json", "x-request-id": requestId },
            },
          );
        }
        return NextResponse.redirect(new URL("/account-suspended", request.url));
      }
    }
  }

  // /admin/* additionally requires platform_admin (early gate — authoritative
  // check is server-side in `requirePlatformAdmin`). Skip the RPC for
  // `/admin/forbidden` (rendered to non-admins, would otherwise loop).
  if (isAdminSurface && pathname.startsWith("/admin") && pathname !== "/admin/forbidden") {
    const { data: isAdmin, error } = await supabase.rpc("fn_is_platform_admin");
    if (error || !isAdmin) {
      return NextResponse.redirect(new URL("/admin/forbidden", request.url));
    }
  }

  return response;
}

export const config = {
  matcher: [
    // Run on all paths except static assets / Next internals.
    //
    // `mjs` entra na lista por um defeito medido: o worker do MapLibre é um
    // módulo `.mjs` servido pelo `public/`, e sem esta extensão ele caía no
    // proxy, que respondia 307 para `/login`. O navegador recebia HTML onde
    // esperava JavaScript e abortava com "non-JavaScript MIME type of
    // text/html" — as rotas do mapa paravam de pintar em produção.
    "/((?!_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js|mjs)$).*)",
    // B-01 (P4.2-08): `/public/**` NÃO é isento pela exclusão de extensões
    // estáticas acima. `/public/tracking/x1.js` (ou `.mjs`/`.css`) casa o
    // handler dinâmico (`[numero]`), então o proxy precisa rodar também nesses
    // caminhos (rate da inspeção + headers no-store/no-referrer do público).
    "/public/:path*",
  ],
};
