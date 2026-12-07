---
impacto: nada_mudou
secao: adicionado
titulo: Desfazer a separação em lote sem N requisições
---

O `PATCH /api/v1/shipments/:id/orders/separacao` deixou de ser só mão única:
além de `{ separado: true }`, aceita `{ separado: false, order_ids }` com a
lista explícita do que a tela acabou de marcar (1 a 200 ids). O desfazer limpa
os carimbos de uma vez, em um único UPDATE filtrado por carga e organização —
antes, desfazer 20 itens seriam 20 PATCHs e uma falha no meio deixaria a carga
pela metade.

A rota continua recusando fora de `montando` com 409 e não toca em quem não
está separado: o segundo desfazer devolve `desfeitos: 0`. A trilha de auditoria
ganhou o evento `shipment.separacao_lote_desfeita`, com a contagem e os ids
limpos no `metadata`. Quem não usa separação em lote não vê diferença.
