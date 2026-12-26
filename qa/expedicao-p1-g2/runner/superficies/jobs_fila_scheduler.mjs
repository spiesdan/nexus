import { NAO } from "./_comum.mjs";

// Jobs, fila e scheduler não têm adapter HTTP: dependem de comandos/observabilidade
// do staging (enfileirar payload inválido, rodar worker, inspecionar dead-letter e
// contagens de inbox) e de fixtures de retenção (expirado x vigente). O adapter
// entra aqui quando DevOps/Backend publicarem os comandos do head.
export const spec = {
  superficie: "jobs_fila_scheduler",
  casos: {
    "ADV-JOB-01": NAO("depende:adaptador_fila_worker_e_contagens"),
    "ADV-JOB-02": NAO("depende:adaptador_fila_e_contrato_payload_sem_company"),
    "ADV-JOB-03": NAO("depende:adaptador_cli_e_inventario_without_global_scopes"),
    "ADV-JOB-04": NAO("depende:adaptador_fila_e_observacao_de_idempotencia"),
    "ADV-JOB-05": NAO("depende:adaptador_fila_e_fixture_dead_letter_por_company"),
    "ADV-JOB-06": NAO("depende:adaptador_scheduler_e_contagens_por_company"),
    "ADV-JOB-07": NAO("depende:adaptador_retencao_e_fixtures_expirado_x_vigente"),
    "ADV-JOB-P01": NAO("depende:adaptador_fila_worker_e_auditoria"),
  },
};
