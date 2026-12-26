import { NAO } from "./_comum.mjs";

// Notificações dependem do contrato de envio (campos, template, destinatário), de
// fixture de push token/dispositivo, de templates de B e de um coletor sintético
// para provar envio único/ausência de envio cruzado. Sem isso, NAO_MEDIDO explícito.
export const spec = {
  superficie: "notificacoes",
  casos: {
    "ADV-NOT-01": NAO("depende:contrato_notificacao_e_coletor_sintetico"),
    "ADV-NOT-02": NAO("depende:fixture_template_ids_e_contrato_notificacao"),
    "ADV-NOT-03": NAO("depende:fixture_push_token_e_contrato_dispositivo"),
    "ADV-NOT-04": NAO("depende:contrato_busca_contatos"),
    "ADV-NOT-05": NAO("depende:contrato_link_notificacao"),
    "ADV-NOT-06": NAO("depende:contrato_dedupe_optout_e_coletor"),
    "ADV-NOT-P01": NAO("depende:contrato_envio_notificacao_e_coletor_sintetico"),
  },
};
