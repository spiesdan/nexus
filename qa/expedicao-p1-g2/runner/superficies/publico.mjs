import { doDominio, marcadoresDaCompany, NAO } from "./_comum.mjs";

export const spec = {
  superficie: "publico",
  casos: {
    "ADV-PUB-01": NAO("depende:contrato_transporte_token_no_tracking_publico"),
    "ADV-PUB-02": {
      executar: async (ctx) => {
        const numeroB = doDominio(ctx.fx, "tracking_publico", "B").numero;
        await ctx.probe({
          nome: "GET /public/tracking/:numero_B?org=org-sintetica-b (anônimo)",
          rota: "GET /public/tracking/:numero",
          base: "publico",
          params: { numero: numeroB },
          query: { org: "org-sintetica-b" },
          status: [404],
          naoConter: marcadoresDaCompany(ctx.fx, "B"),
          uniformeCom: { params: { numero: "SYNTH-TRK-NAO-EXISTE" }, query: { org: "org-sintetica-b" } },
        });
        return { resultado: "tracking por slug de B responde 404 uniforme como número inexistente; sem enumeração" };
      },
    },
    "ADV-PUB-03": NAO("depende:contrato_inspecao_publica_e_transporte_token_pin"),
    "ADV-PUB-04": NAO("depende:contrato_upload_publico_sem_token_forte"),
    "ADV-PUB-05": NAO("depende:fixture_token_expirado_revogado_e_limiares_rate_limit"),
    "ADV-PUB-06": NAO("depende:allowlist_campos_publicos_e_contrato_dom"),
    "ADV-PUB-07": NAO("depende:contrato_storage_url_publica_sem_assinatura"),
    "ADV-PUB-08": NAO("depende:limiares_rate_limit_e_pin_bruteforce"),
    "ADV-PUB-P01": NAO("depende:contrato_tracking_publico_html_l1_l6_z3"),
  },
};
