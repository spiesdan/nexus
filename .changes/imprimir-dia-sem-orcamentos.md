---
impacto: nada_mudou
secao: corrigido
titulo: Imprimir o dia leva só pedidos, sem orçamentos
---

A ação "Imprimir o dia" em Pedidos incluía os orçamentos do dia (status
`rascunho` e `em_analise`) no lote. Agora ela leva apenas pedidos: todos os
outros status continuam entrando, e a contagem do aviso de limite de 50 é
feita sobre os pedidos que realmente vão para o papel.

Se o dia tiver apenas orçamentos, a tela não navega e avisa com clareza que não
há pedido para imprimir. "Imprimir pedidos" por seleção ou lista não mudou.
