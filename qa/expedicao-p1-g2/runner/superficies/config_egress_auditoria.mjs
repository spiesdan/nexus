import { NAO } from "./_comum.mjs";

// Auditorias de configuração/egress/trilha não são HTTP de tenant: exigem captura
// de DNS/egress do staging, snapshot da env efetiva, leitura de banco/backup/bundle,
// vetor de AAD por org, fonte da trilha api_audit_log e config do Sentry.
export const spec = {
  superficie: "config_egress_auditoria",
  casos: {
    "ADV-CFG-01": NAO("depende:captura_egress_dns_logs_staging"),
    "ADV-CFG-02": NAO("depende:snapshot_env_efetiva_staging"),
    "ADV-CFG-03": NAO("depende:auditoria_banco_backup_bundle_e_vetor_aad"),
    "ADV-CFG-04": NAO("depende:fonte_trilha_auditoria_staging"),
    "ADV-CFG-05": NAO("depende:inspecao_erros_logs_sentry_config"),
    "ADV-CFG-P01": NAO("depende:fonte_trilha_auditoria_staging"),
    "T2-READY-01": NAO("depende:adaptador_prontidao_t2_duas_origens_por_org"),
  },
};
