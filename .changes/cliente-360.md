---
impacto: capacidade_nova
secao: adicionado
titulo: Cliente 360: total pago, produtos recorrentes e última compra
---

A ficha do contato ganha a base de três agregações: total pago por pagamento
(títulos ligados por `order_id`, com quantidade, existência de título e saldo
aberto), produtos recorrentes (2+ pedidos distintos, com quantidade, valor e
última compra) e a última compra válida com os itens na ordem do pedido. A regra
de venda válida é a mesma do painel (sem rascunho/cancelado); título sem pedido
não é atribuído ao cliente. Ainda sem mudança de tela.
