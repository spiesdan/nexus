---
impacto: capacidade_nova
secao: adicionado
titulo: Cargas só saem para rota com checagem Google Maps por destino
---

Antes de uma carga virar "Em rota", cada destino precisa de uma checagem
Google Maps registrada: confirmada ou marcada como "sem ficha no Google Maps"
com justificativa explícita. Divergências e erros também bloqueiam até alguém
registrar a decisão na checagem. Cargas que já estão em rota continuam
funcionando normalmente.

A ficha da carga e o payload da rota agora mostram o status da checagem por
parada e o resumo do gate (quantos destinos confirmados, sem ficha, pendentes
ou bloqueados). A API autenticada `/api/v1/shipments/[id]/google-checks` lê,
registra e atualiza as checagens em lote com controle de versão e auditoria.
