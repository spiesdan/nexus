import { NAO } from "./_comum.mjs";

// Sem cliente WebSocket nem contrato de handshake/canais/eventos no head, testar
// socket por HTTP seria teatro. Cada caso declara a dependência exata; o adapter
// WS entra quando Backend/DevOps publicarem URL, handshake e nomes de canal/evento.
export const spec = {
  superficie: "socket",
  casos: {
    "ADV-SOCK-01": NAO("depende:adaptador_socket_ws_e_contrato_canais"),
    "ADV-SOCK-02": NAO("depende:adaptador_socket_ws_e_contrato_canais"),
    "ADV-SOCK-03": NAO("depende:adaptador_socket_ws_handshake_sem_upgrade"),
    "ADV-SOCK-04": NAO("depende:adaptador_socket_ws_e_gatilho_de_evento"),
    "ADV-SOCK-05": NAO("depende:adaptador_socket_ws_tokens_cruzados"),
    "ADV-SOCK-06": NAO("depende:adaptador_socket_ws_canal_system_admin"),
    "ADV-SOCK-07": NAO("depende:adaptador_socket_ws_e_refs_expirado_revogado"),
    "ADV-SOCK-P01": NAO("depende:adaptador_socket_ws_evento_entregue"),
  },
};
