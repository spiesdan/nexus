import { NAO } from "./_comum.mjs";

// Licença/marca/AGPL combina auditoria estática do repo AGPL público, do repo MIT
// (scan de licença/segredo com autoteste de injeção) e páginas públicas (login,
// Sobre e licenças, rodapé, tracking, inspeção). O repo AGPL ainda está sendo
// entregue pelo DevOps e as páginas não têm contrato de URL/L1/L6 fechado.
export const spec = {
  superficie: "licenca_marca_agpl",
  casos: {
    "ADV-LIC-01": NAO("depende:repo_agpl_publico_e_paginas_login_sobre"),
    "ADV-LIC-02": NAO("depende:repo_mit_ci_licenca_com_autoteste_de_injecao"),
    "ADV-LIC-03": NAO("depende:varredura_marca_urls_experiencia_e_egress"),
    "ADV-LIC-04": NAO("depende:secret_scan_repo_historico_e_imagem"),
    "ADV-LIC-05": NAO("depende:config_l1_l6_e_revisao_textos"),
    "ADV-LIC-P01": NAO("depende:repo_agpl_e_paginas_publicas_com_links_fonte"),
  },
};
