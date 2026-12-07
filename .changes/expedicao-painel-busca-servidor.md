---
impacto: nada_mudou
secao: corrigido
titulo: A busca de "Adicionar pedidos" acha qualquer pedido da fila
---

Com centenas de pedidos elegíveis, o painel de adicionar pedidos à carga
carregava só os 50 mais novos e filtrava a busca em memória. Um pedido que
estivesse na página 2 — como o 19740 (61º) e o 19768 (51º) numa fila de 528 —
não aparecia por número nenhum. A busca e a página agora vão para o servidor,
e o painel escreve o total da fila e a página atual.
