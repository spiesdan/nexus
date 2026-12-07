---
impacto: capacidade_nova
secao: adicionado
titulo: Cliente 360 mostra a frequência de cada recorrente e o histórico paginado
---

`produtosRecorrentes` passou a devolver o **intervalo mediano de recompra por
produto** (mediana dos dias entre dias distintos com aquele produto). Menos de
duas ocasiões devolve `null`, que a tela mostra como "—", não 0.

Nova `comprasValidasDoContato` entrega a lista paginada (5 por página) das
compras válidas com número do pedido, status, contagem de itens e total,
respeitando a mesma régua de `contaComoVenda` (rascunho/"Em orçamento" e
cancelado ficam de fora). Pedido sem itens detalhados devolve `itens: null`.
Tudo é calculado no servidor, com `organization_id` explícito.
