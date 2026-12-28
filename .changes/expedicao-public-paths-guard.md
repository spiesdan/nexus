---
impacto: nada_mudou
secao: corrigido
titulo: Rotas do console e do motorista da Expedição chegam ao próprio guard em vez do 401 do proxy
---

As rotas do BFF de console (pedidos, tracker, arquivos, membros, relatórios, exportações, admin e socket) e do P2+ (motorista e notificações) da Expedição passam a atravessar o proxy e chegar ao handler, onde cada uma aplica a própria credencial fail-closed (cookie opaco de console com Origin/CSRF, Bearer de dispositivo `ndm_` ou token Fleetbase do motorista, token admin de console ou sessão `exs_` de platform admin). Antes o proxy respondia `401 Authentication required` antes de a rota existir, porque a allowlist só liberava os webhooks e o namespace `expedicao-bff`.

A liberação é ancorada por namespace, no conjunto exato de segmentos de cada rota e com `$`, sem catch-all em `/api/v1/expedicao/`: sub-path novo, prefixo vizinho ou travessia `/../` não nascem públicos. Cada rota liberada tem guard próprio no handler, coberto por teste unitário.
