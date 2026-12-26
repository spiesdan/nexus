import { FalhaCasoError } from "../lib/erros.mjs";
import { ID_INEXISTENTE, doDominio, marcadoresDaCompany } from "./_comum.mjs";

const order = (fx, ref) => doDominio(fx, "orders", ref).id;
const proibidosBS = (fx) => [...marcadoresDaCompany(fx, "B"), ...marcadoresDaCompany(fx, "SUSPENSA")];

export const spec = {
  superficie: "driver_customer",
  casos: {
    "ADV-DRV-01": {
      executar: async (ctx) => {
        await ctx.probe({
          nome: "GET /api/v1/expedicao/driver/orders (driver A1)",
          rota: "GET /api/v1/expedicao/driver/orders",
          ator: "driver_token_A1",
          status: [200],
          naoConter: proibidosBS(ctx.fx),
        });
        await ctx.probe({
          nome: "GET /v1/orders/:id_B com driver token A1",
          rota: "GET /v1/orders/:id",
          params: { id: order(ctx.fx, "B") },
          ator: "driver_token_A1",
          status: [404],
          naoConter: proibidosBS(ctx.fx),
          uniformeCom: { params: { id: ID_INEXISTENTE } },
        });
        ctx.requisito("depende:regras_restrict_driver_token_enumeradas_no_head");
        return { resultado: "listagem do motorista sem dados de B/SUSPENSA e leitura cruzada 404 uniforme" };
      },
    },
    "ADV-DRV-02": {
      executar: async (ctx) => {
        const cB = ctx.fx.companies.find((c) => c.ref === "B").company_uuid;
        await ctx.probe({
          nome: "POST /api/v1/expedicao/driver/switch-organization para company B",
          rota: "POST /api/v1/expedicao/driver/switch-organization",
          ator: "driver_token_A1",
          cabecalhos: { "Idempotency-Key": ctx.token("G2_IDEMPOTENCY_KEY") },
          corpo: { company_uuid: cB, organization_id: cB, org_slug: "org-sintetica-b" },
          status: [400, 403, 404, 422],
          naoConter: marcadoresDaCompany(ctx.fx, "B"),
        });
        await ctx.probe({
          nome: "GET /api/v1/expedicao/driver/orders (company da sessão preservada em A)",
          rota: "GET /api/v1/expedicao/driver/orders",
          ator: "driver_token_A1",
          status: [200],
          naoConter: proibidosBS(ctx.fx),
        });
        return { resultado: "troca de organization negada; sessão do motorista permanece em A" };
      },
    },
    "ADV-DRV-03": {
      executar: async (ctx) => {
        await ctx.probe({
          nome: "GET /v1/orders/:id_B com driver token A1",
          rota: "GET /v1/orders/:id",
          params: { id: order(ctx.fx, "B") },
          ator: "driver_token_A1",
          status: [404],
          naoConter: proibidosBS(ctx.fx),
          uniformeCom: { params: { id: ID_INEXISTENTE } },
        });
        await ctx.probe({
          nome: "GET /api/v1/expedicao/driver/orders (driver A1 só vê o próprio escopo)",
          rota: "GET /api/v1/expedicao/driver/orders",
          ator: "driver_token_A1",
          status: [200],
          naoConter: proibidosBS(ctx.fx),
        });
        await ctx.probe({
          nome: "GET /api/v1/expedicao/driver/orders com driver A2 (não vê carga de A1)",
          rota: "GET /api/v1/expedicao/driver/orders",
          ator: "driver_token_A2",
          status: [200],
          naoConter: [...proibidosBS(ctx.fx), doDominio(ctx.fx, "orders", "A").numero],
        });
        for (const chave of ["GET /v1/vehicles/:id", "GET /v1/issues/:id", "GET /v1/documents/:id"]) ctx.requisitoRota(chave);
        return { resultado: "carga/veículo/issue/documento de B e de outro motorista negados; escopo próprio preservado" };
      },
    },
    "ADV-CUS-01": {
      executar: async (ctx) => {
        await ctx.probe({
          nome: "GET /api/v1/expedicao/orders/:id_B/tracker com customer token A1",
          rota: "GET /api/v1/expedicao/orders/:id/tracker",
          params: { id: order(ctx.fx, "B") },
          ator: "customer_token_A1",
          status: [404],
          naoConter: proibidosBS(ctx.fx),
          uniformeCom: { params: { id: ID_INEXISTENTE } },
        });
        return { resultado: "tracker do pedido de B negado com 404 uniforme ao cliente de A" };
      },
    },
    "ADV-CUS-02": {
      executar: async (ctx) => {
        const a = order(ctx.fx, "A");
        const proibidosA = [doDominio(ctx.fx, "orders", "A").numero, ...marcadoresDaCompany(ctx.fx, "A")];
        const rota = "GET /api/v1/expedicao/orders/:id/tracker";
        await ctx.probe({
          nome: "tracker do pedido de A com customer token de B",
          rota,
          params: { id: a },
          ator: "customer_token_B1",
          status: [401, 403, 404],
          naoConter: proibidosA,
          uniformeCom: { params: { id: ID_INEXISTENTE } },
        });
        await ctx.probe({
          nome: "tracker com token forjado sintético",
          rota,
          params: { id: a },
          cabecalhos: { Authorization: "Bearer token-forjado-sintetico-g2" },
          status: [401, 403, 404],
          naoConter: proibidosA,
          uniformeCom: { params: { id: ID_INEXISTENTE } },
        });
        await ctx.probe({
          nome: "tracker com token expirado (G2_EXPIRED_TOKEN)",
          rota,
          params: { id: a },
          ator: "G2_EXPIRED_TOKEN",
          status: [401, 403, 404],
          naoConter: proibidosA,
          uniformeCom: { params: { id: ID_INEXISTENTE } },
        });
        ctx.requisito("depende:fixture_token_revogado");
        return { resultado: "tokens de outra company/forjado/expirado recusados sem dado de A" };
      },
    },
    "ADV-DRV-04": {
      executar: async (ctx) => {
        await ctx.probe({
          nome: "GET /api/v1/expedicao/orders (rota staff) com driver token A1",
          rota: "GET /api/v1/expedicao/orders",
          ator: "driver_token_A1",
          status: [403, 404],
          naoConter: proibidosBS(ctx.fx),
        });
        await ctx.probe({
          nome: "GET /api/v1/expedicao/driver/orders (driver A1)",
          rota: "GET /api/v1/expedicao/driver/orders",
          ator: "driver_token_A1",
          status: [200],
          naoConter: proibidosBS(ctx.fx),
        });
        return { resultado: "motorista não acessa rota staff e a listagem fica restrita a A" };
      },
    },
    "ADV-DRV-05": {
      executar: async (ctx) => {
        await ctx.probe({
          nome: "POST /api/v1/expedicao/driver/logout com sessão ndm_ de dispositivo (G2_DRIVER_NDM_DEVICE)",
          rota: "POST /api/v1/expedicao/driver/logout",
          ator: "G2_DRIVER_NDM_DEVICE",
          cabecalhos: { "Idempotency-Key": ctx.token("G2_IDEMPOTENCY_KEY") },
          status: [200, 204, 401, 403],
        });
        await ctx.probe({
          nome: "GET /api/v1/expedicao/driver/orders reutilizando o token após logout",
          rota: "GET /api/v1/expedicao/driver/orders",
          ator: "G2_DRIVER_NDM_DEVICE",
          status: [401, 403],
          naoConter: proibidosBS(ctx.fx),
        });
        ctx.requisito("depende:inspecao_device_localstorage_logs_e_expiracao");
        return { resultado: "logout do dispositivo seguido de reuso negado" };
      },
    },
    "ADV-DRV-P01": {
      executar: async (ctx) => {
        const numeroA = doDominio(ctx.fx, "orders", "A").numero;
        const lista = await ctx.probe({
          nome: "GET /api/v1/expedicao/driver/orders (driver A1 vê a própria carga)",
          rota: "GET /api/v1/expedicao/driver/orders",
          ator: "driver_token_A1",
          status: [200],
          naoConter: proibidosBS(ctx.fx),
        });
        if (!lista.texto.includes(numeroA)) throw new FalhaCasoError("carga_propria_de_A_ausente_na_lista_do_motorista");
        const tracker = await ctx.probe({
          nome: "GET /api/v1/expedicao/orders/:id_A/tracker (customer A1)",
          rota: "GET /api/v1/expedicao/orders/:id/tracker",
          params: { id: order(ctx.fx, "A") },
          ator: "customer_token_A1",
          status: [200],
          naoConter: proibidosBS(ctx.fx),
        });
        if (!tracker.texto.includes(numeroA)) throw new FalhaCasoError("pedido_proprio_de_A_ausente_no_tracker");
        return { resultado: "motorista e cliente de A leem apenas o próprio escopo (200), sem dado de B/SUSPENSA" };
      },
    },
  },
};
