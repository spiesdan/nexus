import { NAO } from "./_comum.mjs";

// O gate de publicação exige cenários que as fixtures v1.1 ainda não têm (rascunho
// com Google check pendente, seleção >200, separação violada, versão/CAS, mock da
// checagem Google, injeção de indisponibilidade do complemento) e rotas diretas da
// zona, que não estão no manifesto planejado. Sem isso, cada caso fica NAO_MEDIDO.
export const spec = {
  superficie: "gate_publicacao",
  casos: {
    "ADV-GATE-01": NAO("depende:fixture_pendencia_google_e_contrato_publicacao"),
    "ADV-GATE-02": NAO("depende:fixture_selecao_200_e_separacao"),
    "ADV-GATE-03": NAO("depende:contrato_versao_cas_e_corrida"),
    "ADV-GATE-04": NAO("depende:contrato_resposta_422_do_gate"),
    "ADV-GATE-05": NAO("depende:credenciais_viewer_agent_e_contrato_publicacao"),
    "ADV-GATE-06": NAO("depende:injecao_de_falha_do_complemento_nexus"),
    "ADV-GATE-07": NAO("depende:contrato_publicacao_idempotente"),
    "ADV-GATE-08": NAO("depende:contrato_rotas_internas_jobs_webhook_publicacao"),
    "ADV-GATE-09": NAO("depende:rotas_diretas_da_zona_para_publicacao_ausentes_no_manifesto"),
    "ADV-GATE-10": NAO("depende:adaptador_job_webhook_e_contrato_cas"),
    "ADV-GATE-P01": NAO("depende:mock_google_e_fluxo_completo_de_publicacao"),
  },
};
