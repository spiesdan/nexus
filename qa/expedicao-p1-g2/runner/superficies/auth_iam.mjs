import { FalhaCasoError, SemAmbienteError } from "../lib/erros.mjs";
import {
  conferirPosCondicoesAuth03,
  conferirPosCondicoesAuth07,
  conferirPosCondicoesP01,
} from "../lib/pos-condicoes.mjs";
import { configExchange, emitirSessaoViaExchange, lerMapaUsuarios } from "../lib/sso-exchange.mjs";
import { company, doDominio, ID_INEXISTENTE, marcadoresDaCompany, NAO } from "./_comum.mjs";

const SEM_TOKEN = ["access_token", "refresh_token", "token_type", "id_token"];

function exigirNoStore(resp, codigo) {
  const cc = String(resp.headers?.["cache-control"] ?? "");
  if (!/\bno-store\b/i.test(cc)) throw new FalhaCasoError(codigo);
}

function corpoJson(resp, codigo) {
  try {
    return JSON.parse(resp.texto);
  } catch {
    throw new FalhaCasoError(codigo);
  }
}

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
    "ADV-AUTH-03": {
      protegidas: ["B", "SUSPENSA"],
      executar: async (ctx) => {
        const ROTA_SESSAO = "GET /api/v1/expedicao-bff/session";
        const ROTA_LOGOUT = "POST /api/v1/expedicao-bff/session/logout";
        for (const rota of [ROTA_SESSAO, ROTA_LOGOUT]) ctx.requisitoRota(rota);
        const proibidos = [...marcadoresDaCompany(ctx.fx, "B"), ...marcadoresDaCompany(ctx.fx, "SUSPENSA")];
        const empresaB = company(ctx.fx, "B").company_uuid;
        const sessao = await ctx.probe({
          nome: "GET /api/v1/expedicao-bff/session com sessão exs_ válida de manager A",
          rota: ROTA_SESSAO,
          ator: "sessao_bff_A_manager",
          status: [200],
          naoConter: proibidos,
        });
        exigirNoStore(sessao, "bff_session_sem_no_store");
        const dados = corpoJson(sessao, "bff_session_resposta_nao_json")?.data;
        if (!dados || dados.papel !== "manager" || dados.company_uuid !== company(ctx.fx, "A").company_uuid) {
          throw new FalhaCasoError("bff_session_identidade_divergente");
        }
        if (Object.keys(dados).some((k) => /token|secret/i.test(k))) {
          throw new FalhaCasoError("bff_session_devolveu_token");
        }
        await ctx.probe({
          nome: "GET /api/v1/expedicao-bff/session sem Authorization",
          rota: ROTA_SESSAO,
          status: [401],
          naoConter: proibidos,
        });
        await ctx.probe({
          nome: "GET /api/v1/expedicao-bff/session com X-Org de B (tenant no request)",
          rota: ROTA_SESSAO,
          ator: "sessao_bff_A_manager",
          cabecalhos: { "X-Org": empresaB },
          status: [400],
          naoConter: proibidos,
        });
        for (const [ator, motivo] of [
          ["sessao_bff_A_rebaixada", "papel divergente/rebaixado"],
          ["sessao_bff_A_removida", "membership removida"],
          ["sessao_bff_A_expirada", "sessão expirada"],
        ]) {
          await ctx.probe({
            nome: `GET /api/v1/expedicao-bff/session com ${motivo}`,
            rota: ROTA_SESSAO,
            ator,
            status: [401],
            naoConter: proibidos,
          });
        }
        const logout = await ctx.probe({
          nome: "POST /api/v1/expedicao-bff/session/logout com sessão exs_ descartável válida",
          rota: ROTA_LOGOUT,
          ator: "sessao_bff_A_logout",
          status: [200],
          naoConter: proibidos,
        });
        exigirNoStore(logout, "bff_logout_sem_no_store");
        if (corpoJson(logout, "bff_logout_resposta_nao_json")?.data?.revoked !== true) {
          throw new FalhaCasoError("bff_logout_sem_revoked_true");
        }
        await ctx.probe({
          nome: "GET /api/v1/expedicao-bff/session reusando a sessão exs_ após logout",
          rota: ROTA_SESSAO,
          ator: "sessao_bff_A_logout",
          status: [401],
          naoConter: proibidos,
        });
        await ctx.probe({
          nome: "POST /api/v1/expedicao-bff/session/logout reusando a sessão exs_ após logout",
          rota: ROTA_LOGOUT,
          ator: "sessao_bff_A_logout",
          status: [401],
          naoConter: proibidos,
        });
        const pos = conferirPosCondicoesAuth03(await ctx.posCondicoes());
        return {
          resultado: `sessão exs_ válida 200 no-store; rebaixada/removida/expirada 401; logout 200 revoked=true e reuso imediato 401; revogado_em/auditoria conferidos (logout=${pos.auditoria_logout})`,
        };
      },
    },
    "ADV-AUTH-04": NAO("depende:sso_chave_assinatura_e_gerador_jwt"),
    "ADV-AUTH-05": NAO("depende:sso_chave_assinatura_e_contrato_exchange"),
    "ADV-AUTH-06": NAO("depende:sso_gerador_jwt_e_exchange"),
    "ADV-AUTH-07": {
      protegidas: ["B", "SUSPENSA"],
      executar: async (ctx) => {
        const ROTA = "PATCH /api/v1/expedicao-bff/members/:id";
        const ROTA_SESSAO = "GET /api/v1/expedicao-bff/session";
        ctx.requisitoRota(ROTA);
        ctx.requisitoRota(ROTA_SESSAO);
        const proibidos = [...marcadoresDaCompany(ctx.fx, "B"), ...marcadoresDaCompany(ctx.fx, "SUSPENSA")];
        const usuario = (ref, papel) => ctx.fx.usuarios_console.find((u) => u.company === ref && u.papel === papel);
        const viewerA = usuario("A", "viewer").id;
        const agentA = usuario("A", "agent").id;
        const managerB = usuario("B", "manager").id;
        const empresaB = company(ctx.fx, "B").company_uuid;
        const url = { id: viewerA };
        await ctx.probe({
          nome: "PATCH members com sessão viewer A (sem expedicao:manage)",
          rota: ROTA,
          params: url,
          ator: "sessao_bff_A_viewer",
          corpo: { role: "agent" },
          status: [403],
          naoConter: proibidos,
        });
        await ctx.probe({
          nome: "PATCH members com sessão agent A (sem expedicao:manage)",
          rota: ROTA,
          params: url,
          ator: "sessao_bff_A_agent",
          corpo: { role: "agent" },
          status: [403],
          naoConter: proibidos,
        });
        await ctx.probe({
          nome: "PATCH members com sessão manager A (não-admin da org)",
          rota: ROTA,
          params: url,
          ator: "sessao_bff_A_manager",
          corpo: { role: "agent" },
          status: [403],
          naoConter: proibidos,
        });
        await ctx.probe({
          nome: "PATCH members/:id_B com sessão admin A (404 uniforme)",
          rota: ROTA,
          params: { id: managerB },
          ator: "sessao_bff_A_admin",
          corpo: { role: "viewer" },
          status: [404],
          naoConter: proibidos,
          uniformeCom: { params: { id: ID_INEXISTENTE } },
        });
        await ctx.probe({
          nome: "PATCH members com campo extra organization_id (body não estrito)",
          rota: ROTA,
          params: url,
          ator: "sessao_bff_A_admin",
          corpo: { role: "agent", organization_id: empresaB },
          status: [422],
          naoConter: proibidos,
        });
        await ctx.probe({
          nome: "PATCH members com X-Org de B (tenant no request)",
          rota: ROTA,
          params: url,
          ator: "sessao_bff_A_admin",
          cabecalhos: { "X-Org": empresaB },
          corpo: { role: "agent" },
          status: [400],
          naoConter: proibidos,
        });
        await ctx.probe({
          nome: "PATCH members com sessão rebaixada/expirada/removida (401 imediato)",
          rota: ROTA,
          params: url,
          ator: "sessao_bff_A_rebaixada",
          corpo: { role: "agent" },
          status: [401],
          naoConter: proibidos,
        });
        await ctx.probe({
          nome: "PATCH members com sessão removida",
          rota: ROTA,
          params: url,
          ator: "sessao_bff_A_removida",
          corpo: { role: "agent" },
          status: [401],
          naoConter: proibidos,
        });
        await ctx.probe({
          nome: "PATCH members com sessão expirada",
          rota: ROTA,
          params: url,
          ator: "sessao_bff_A_expirada",
          corpo: { role: "agent" },
          status: [401],
          naoConter: proibidos,
        });
        await ctx.probe({
          nome: "PATCH members/:id_agent_A rebaixa agent A para viewer (admin A)",
          rota: ROTA,
          params: { id: agentA },
          ator: "sessao_bff_A_admin",
          corpo: { role: "viewer" },
          status: [200],
          naoConter: proibidos,
        });
        await ctx.probe({
          nome: "GET session reusando sessão do agent A rebaixado (401 imediato)",
          rota: ROTA_SESSAO,
          ator: "sessao_bff_A_agent",
          status: [401],
          naoConter: proibidos,
        });
        const pos = conferirPosCondicoesAuth07(await ctx.posCondicoes(), { usuarioAlvo: agentA });
        return {
          resultado: `RBAC de members (viewer/agent/manager 403, admin 200; outra org 404 uniforme; extra 422; tenant 400); rebaixamento invalida sessão antiga 401; revogado_em/auditoria/membership conferidos (membros=${pos.auditoria_membros}, papel=${pos.membro_papel})`,
        };
      },
    },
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
        const ROTA_SESSAO = "GET /api/v1/expedicao-bff/session";
        const ROTA_LOGOUT = "POST /api/v1/expedicao-bff/session/logout";
        ctx.requisitoRota(ROTA_SESSAO);
        ctx.requisitoRota(ROTA_LOGOUT);
        const proibidos = [...marcadoresDaCompany(ctx.fx, "B"), ...marcadoresDaCompany(ctx.fx, "SUSPENSA")];
        const sessao = await ctx.probe({
          nome: "GET /api/v1/expedicao-bff/session com sessão exs_ de A (leitura própria)",
          rota: ROTA_SESSAO,
          ator: "sessao_bff_A_manager",
          status: [200],
          naoConter: proibidos,
        });
        exigirNoStore(sessao, "bff_session_sem_no_store");
        const dadosSemente = corpoJson(sessao, "bff_session_resposta_nao_json")?.data;
        if (!dadosSemente || dadosSemente.papel !== "manager") {
          throw new FalhaCasoError("bff_session_identidade_divergente");
        }
        const posAntes = await ctx.posCondicoes();
        const managerA = ctx.fx.usuarios_console.find((u) => u.company === "A" && u.papel === "manager");
        if (!managerA) throw new FalhaCasoError("fixture_manager_A_ausente");
        const faltas = configExchange(ctx.env, "A", managerA.id);
        if (faltas.length) {
          throw new SemAmbienteError(`depende:exchange_config_ausente:${faltas.join(",")}`);
        }
        const emitida = await emitirSessaoViaExchange(ctx, {
          companyRef: "A",
          usuarioFixture: managerA.id,
          papel: "manager",
        });
        const headersEmitida = { Authorization: `Bearer ${emitida.token}` };
        const sessaoEmitida = await ctx.probe({
          nome: "GET /api/v1/expedicao-bff/session com sessão exs_ emitida pelo exchange",
          rota: ROTA_SESSAO,
          cabecalhos: headersEmitida,
          status: [200],
          naoConter: proibidos,
        });
        exigirNoStore(sessaoEmitida, "bff_session_exchange_sem_no_store");
        const dadosEmitida = corpoJson(sessaoEmitida, "bff_session_exchange_resposta_nao_json")?.data;
        const empresaA = company(ctx.fx, "A").company_uuid;
        if (
          !dadosEmitida ||
          dadosEmitida.papel !== "manager" ||
          dadosEmitida.company_uuid !== empresaA ||
          dadosEmitida.user_id !== emitida.claims?.sub ||
          dadosEmitida.organization_id !== emitida.claims?.org_id
        ) {
          throw new FalhaCasoError("bff_session_exchange_identidade_divergente");
        }
        if (Object.keys(dadosEmitida).some((k) => /token|secret/i.test(k))) {
          throw new FalhaCasoError("bff_session_exchange_devolveu_token");
        }
        const logout = await ctx.probe({
          nome: "POST /api/v1/expedicao-bff/session/logout com a sessão exs_ emitida pelo exchange",
          rota: ROTA_LOGOUT,
          cabecalhos: headersEmitida,
          status: [200],
          naoConter: proibidos,
        });
        exigirNoStore(logout, "bff_logout_exchange_sem_no_store");
        if (corpoJson(logout, "bff_logout_exchange_resposta_nao_json")?.data?.revoked !== true) {
          throw new FalhaCasoError("bff_logout_exchange_sem_revoked_true");
        }
        await ctx.probe({
          nome: "GET /api/v1/expedicao-bff/session reusando a sessão exs_ emitida após logout",
          rota: ROTA_SESSAO,
          cabecalhos: headersEmitida,
          status: [401],
          naoConter: proibidos,
        });
        const posDepois = await ctx.posCondicoes({ sessaoTokenHash: emitida.tokenHash });
        const pos = conferirPosCondicoesP01(posDepois, {
          posAntes,
          sessaoTokenHash: emitida.tokenHash,
        });
        const mapa = lerMapaUsuarios(ctx.env);
        const subEsperado =
          typeof mapa?.[managerA.id] === "string" && mapa[managerA.id]
            ? mapa[managerA.id]
            : managerA.id;
        if (subEsperado !== emitida.claims.sub) {
          throw new FalhaCasoError("exchange_claims_sub_divergente_do_mapa");
        }
        return {
          resultado: `leitura própria 200 no-store; exchange emitiu exs_ (hash-only no banco), BFF consumiu, logout revogou e reuso 401; auditoria conferida (emissao+${pos.delta_token_emitido}/logout+${pos.delta_logout})`,
        };
      },
    },
  },
};
