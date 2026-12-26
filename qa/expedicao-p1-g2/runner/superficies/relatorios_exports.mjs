import { ID_INEXISTENTE, doDominio, marcadoresDaCompany, NAO } from "./_comum.mjs";

const exportId = (fx, ref) => doDominio(fx, "reports_exports", ref).id;

export const spec = {
  superficie: "relatorios_exports",
  casos: {
    "ADV-REP-01": NAO("depende:contrato_query_config_e_export"),
    "ADV-REP-02": {
      executar: async (ctx) => {
        const b = exportId(ctx.fx, "B");
        const proibidos = marcadoresDaCompany(ctx.fx, "B");
        await ctx.probe({
          nome: "GET /v1/reports/:id_B (zona)",
          rota: "GET /v1/reports/:id",
          params: { id: b },
          ator: "api_key_A",
          status: [404],
          naoConter: proibidos,
          uniformeCom: { params: { id: ID_INEXISTENTE } },
        });
        await ctx.probe({
          nome: "GET /api/v1/expedicao/reports/:id_B (BFF)",
          rota: "GET /api/v1/expedicao/reports/:id",
          params: { id: b },
          ator: "sessao_console_A",
          status: [404],
          naoConter: proibidos,
          uniformeCom: { params: { id: ID_INEXISTENTE } },
        });
        return { resultado: "relatório/export de B negado com 404 uniforme na zona e no BFF" };
      },
    },
    "ADV-REP-03": {
      executar: async (ctx) => {
        const a = exportId(ctx.fx, "A");
        await ctx.probe({
          nome: "GET /api/v1/expedicao/exports/:id_A/download com sessão de B",
          rota: "GET /api/v1/expedicao/exports/:id/download",
          params: { id: a },
          ator: "sessao_console_B",
          status: [404],
          naoConter: marcadoresDaCompany(ctx.fx, "A"),
          uniformeCom: { params: { id: ID_INEXISTENTE } },
        });
        return { resultado: "sessão de B não baixa export de A (404 uniforme)" };
      },
    },
    "ADV-REP-04": NAO("depende:credenciais_viewer_agent_e_contrato_export"),
    "ADV-REP-05": NAO("depende:contrato_export_e_observacao_da_fila"),
    "ADV-REP-06": NAO("depende:worker_adapter_e_observacao_do_arquivo_gerado"),
    "ADV-REP-07": NAO("depende:contrato_query_config_e_url_de_arquivo_expirado"),
    "ADV-REP-P01": NAO("depende:contrato_export_e_url_assinada"),
  },
};
