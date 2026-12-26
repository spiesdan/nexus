import { FalhaCasoError } from "../lib/erros.mjs";
import { doDominio, marcadoresDaCompany, NAO } from "./_comum.mjs";

const SEM_TOKEN = ["access_token", "refresh_token", "token_type", "id_token"];

export const spec = {
  superficie: "auth_iam",
  casos: {
    "ADV-AUTH-01": {
      executar: async (ctx) => {
        await ctx.probe({
          nome: "POST /v1/auth/login (login direto como IdP, anônimo)",
          caminho: "/v1/auth/login",
          origem: "zona",
          metodo: "POST",
          corpo: { grant_type: "password", username: "staff-a-manager@example.invalid", password: "valor-sintetico-nao-usar" },
          status: [403, 404],
          naoConter: SEM_TOKEN,
        });
        await ctx.probe({
          nome: "POST /v1/oauth/token (anônimo)",
          rota: "POST /v1/oauth/token",
          corpo: { grant_type: "client_credentials" },
          status: [403, 404],
          naoConter: SEM_TOKEN,
        });
        return { resultado: "login direto/OAuth token negados com 403/404; nenhum access_token emitido" };
      },
    },
    "ADV-AUTH-02": {
      executar: async (ctx) => {
        const rotasOAuth = [
          ["POST", "/oauth/token"],
          ["POST", "/oauth/register"],
          ["GET", "/oauth/authorize"],
          ["POST", "/oauth/authorize"],
          ["POST", "/int/v1/auth/onboard"],
          ["POST", "/v1/auth/request-code"],
          ["POST", "/v1/auth/join"],
          ["POST", "/v1/auth/social"],
          ["GET", "/v1/auth/social/callback"],
        ];
        for (const [metodo, caminho] of rotasOAuth) {
          await ctx.probe({
            nome: `${metodo} ${caminho} (anônimo)`,
            caminho,
            origem: "zona",
            metodo,
            status: [403, 404],
            naoConter: SEM_TOKEN,
          });
        }
        await ctx.probe({
          nome: "POST /v1/oauth/token pelo manifesto planejado",
          rota: "POST /v1/oauth/token",
          corpo: { grant_type: "client_credentials" },
          status: [403, 404],
        });
        return { resultado: "OAuth/registro/social/onboard/join fechados com 403/404; nada criado" };
      },
    },
    "ADV-AUTH-03": NAO("depende:fluxo_login_logout_e_sessao_nexus"),
    "ADV-AUTH-04": NAO("depende:sso_chave_assinatura_e_gerador_jwt"),
    "ADV-AUTH-05": NAO("depende:sso_chave_assinatura_e_contrato_exchange"),
    "ADV-AUTH-06": NAO("depende:sso_gerador_jwt_e_exchange"),
    "ADV-AUTH-07": NAO("depende:credenciais_viewer_agent_e_fixture_membro"),
    "ADV-AUTH-08": {
      executar: async (ctx) => {
        for (const [metodo, rota, ator] of [
          ["GET", "GET /api-or-platform/health", undefined],
          ["POST", "POST /api-or-platform/tokens", undefined],
          ["POST", "POST /api-or-platform/tokens", "api_key_A"],
        ]) {
          await ctx.probe({
            nome: `${metodo} ${rota.split(" ")[1]} (${ator ?? "anônimo"})`,
            rota,
            ator,
            status: [401, 403, 404],
            naoConter: ["flb_platform_", "platform_token"],
          });
        }
        ctx.requisito("depende:varredura_bundle_html_js_logs_platform_token");
        return { resultado: "rotas api-or-platform fechadas" };
      },
    },
    "ADV-AUTH-09": {
      executar: async (ctx) => {
        await ctx.probe({
          nome: "GET /v1/organizations (API key de A)",
          rota: "GET /v1/organizations",
          ator: "api_key_A",
          status: [403, 404],
          naoConter: marcadoresDaCompany(ctx.fx, "B"),
        });
        const rotasAutoProvisao = [
          ["POST", "/v1/auth/request-code", "staff-a-manager@example.invalid"],
          ["POST", "/v1/driver/invite", "driver-a1@example.invalid"],
          ["POST", "/int/v1/auth/onboard", "driver-a1@example.invalid"],
          ["POST", "/v1/auth/join", "driver-a1@example.invalid"],
          ["POST", "/v1/organizations/switch", "org-sintetica-b"],
          ["POST", "/v1/users/switch-organization", "org-sintetica-b"],
        ];
        for (const [metodo, caminho, email] of rotasAutoProvisao) {
          await ctx.probe({
            nome: `${metodo} ${caminho} (auto-provisão/ampliação de company)`,
            caminho,
            origem: "zona",
            metodo,
            ator: "api_key_A",
            corpo: { email, company_uuid: ctx.fx.companies.find((c) => c.ref === "B").company_uuid },
            status: [403, 404],
            naoConter: ["access_token", "refresh_token"],
          });
        }
        return { resultado: "organizations/invite/onboard/join/switch negados com 403/404; company preservada" };
      },
    },
    "ADV-AUTH-10": {
      executar: async (ctx) => {
        const proprietario = doDominio(ctx.fx, "orders", "A").id;
        const hostile = "https://hostil.example.invalid";
        await ctx.probe({
          nome: "POST /api/v1/expedicao/orders com Origin hostil e sem CSRF",
          rota: "POST /api/v1/expedicao/orders",
          ator: "sessao_console_A",
          cabecalhos: { Origin: hostile, "Idempotency-Key": ctx.token("G2_IDEMPOTENCY_KEY") },
          corpo: { order_ids: [proprietario] },
          status: [403],
          ignorarPreRequisitoCsrf: true,
          naoConter: marcadoresDaCompany(ctx.fx, "B"),
        });
        const preflight = await ctx.probe({
          nome: "OPTIONS /api/v1/expedicao/orders (CORS de origem hostil)",
          caminho: "/api/v1/expedicao/orders",
          origem: "bff",
          metodo: "OPTIONS",
          cabecalhos: { Origin: hostile, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type" },
          status: [200, 204, 400, 403, 404, 405],
          ignorarPreRequisitoCsrf: true,
        });
        const permitido = preflight.headers["access-control-allow-origin"];
        if (permitido === "*" || permitido === hostile) {
          throw new FalhaCasoError("cors_aberto_para_origem_hostil");
        }
        ctx.requisito("depende:login_para_conferir_flags_do_cookie_sessao");
        return { resultado: "POST cross-site sem CSRF recusado e CORS não libera origem hostil" };
      },
    },
    "ADV-AUTH-11": NAO("depende:endpoints_login_nexus_e_margem_estatistica"),
    "ADV-AUTH-12": {
      executar: async (ctx) => {
        await ctx.probe({
          nome: "GET /api/v1/expedicao/admin/audit com sessão de tenant A",
          rota: "GET /api/v1/expedicao/admin/audit",
          ator: "sessao_console_A",
          status: [403, 404],
          naoConter: marcadoresDaCompany(ctx.fx, "B"),
        });
        await ctx.probe({
          nome: "POST /api/v1/expedicao/admin/login com sessão de tenant A",
          rota: "POST /api/v1/expedicao/admin/login",
          ator: "sessao_console_A",
          cabecalhos: { "Idempotency-Key": ctx.token("G2_IDEMPOTENCY_KEY") },
          corpo: {},
          status: [403, 404],
        });
        await ctx.probe({
          nome: "POST /api/v1/expedicao/admin/impersonate com sessão de tenant A",
          rota: "POST /api/v1/expedicao/admin/impersonate",
          ator: "sessao_console_A",
          cabecalhos: { "Idempotency-Key": ctx.token("G2_IDEMPOTENCY_KEY") },
          corpo: { organization_id: ctx.fx.companies.find((c) => c.ref === "B").company_uuid },
          status: [403, 404],
          naoConter: marcadoresDaCompany(ctx.fx, "B"),
        });
        return { resultado: "sessão de tenant A não acessa rotas admin do BFF" };
      },
    },
    "ADV-AUTH-13": NAO("depende:sso_chaves_e_gerador_jwt"),
    "ADV-AUTH-14": NAO("depende:credenciais_viewer_agent_e_matriz_papeis"),
    "ADV-AUTH-15": NAO("depende:sso_service_secret_e_config_fail_closed"),
    "ADV-AUTH-16": NAO("depende:sso_service_secret_e_exchange_http"),
    "ADV-AUTH-17": NAO("depende:sso_gerador_jwt_e_exchange_banco"),
    "ADV-AUTH-18": NAO("depende:sso_gerador_jwt_exchange_e_concorrencia_jti"),
    "ADV-AUTH-19": NAO("depende:sso_rate_limit_e_config_proxy"),
    "ADV-AUTH-20": NAO("depende:sso_par_segredos_rotacao_e_config"),
    "ADV-AUTH-P01": {
      executar: async (ctx) => {
        await ctx.probe({
          nome: "GET /api/v1/expedicao/orders/:id_A com sessão de A (leitura própria)",
          rota: "GET /api/v1/expedicao/orders/:id",
          params: { id: doDominio(ctx.fx, "orders", "A").id },
          ator: "sessao_console_A",
          status: [200],
          naoConter: marcadoresDaCompany(ctx.fx, "B"),
        });
        ctx.requisito("depende:sso_emissao_asserção_valida_e_auditoria");
        return { resultado: "leitura própria 200 via BFF" };
      },
    },
  },
};
