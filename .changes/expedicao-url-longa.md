---
impacto: nada_mudou
secao: corrigido
titulo: Lista de expedição não estoura mais a URL do banco
---

A lista de expedição montava uma URL com todos os `order_id` e todos os
`destination_id` da organização. Com ~200 e ~300 UUIDs o proxy do banco
respondia **414 URI Too Long** e a tela não abria — medido em produção em
07/12/2026 (41 respostas 414 em 12 h).

Os campos das paradas agora vêm embutidos na consulta de cargas pela própria
chave estrangeira, sem lista de ids. A busca de `GET /api/v1/shipments` pelo
cliente seguiu o mesmo caminho: filtra pelo pedido embutido em vez de mandar os
ids das cargas na URL. Nenhum dado muda; a carga sem pedidos continua na
listagem sem busca.
