import { NAO } from "./_comum.mjs";

// Admin/console exige execução de fora da rede permitida, ator admin de sistema
// sintético com 2FA/allowlist de IP, fixture de código backup/sessão expirada e
// fonte de leitura da trilha admin. Nenhum desses insumos está nas fixtures v1.1.
export const spec = {
  superficie: "admin_console",
  casos: {
    "ADV-ADM-01": NAO("depende:execucao_externa_rede_e_url_publica_da_zona"),
    "ADV-ADM-02": NAO("depende:fixture_admin_2fa_e_ip_allowlist"),
    "ADV-ADM-03": NAO("depende:credenciais_admin_sistema_e_trilha"),
    "ADV-ADM-04": NAO("depende:fixture_admin_2fa_backup_sessao_expirada_e_trilha"),
    "ADV-ADM-P01": NAO("depende:fixture_admin_sistema_2fa_e_ip_permitido"),
  },
};
