---
impacto: nada_mudou
secao: corrigido
titulo: Barra do pedido inteira no desktop e "Salvar orçamento" na barra
---

A barra do editor de pedido deixa de depender de `sticky` no último filho (que
ficava no fluxo, abaixo da dobra, no desktop): a página vira coluna com a altura
do conteúdo e a barra é o rodapé fixo da coluna, visível no topo, no meio e no
fim. No celular ela continua no rodapé, agora com o resumo em uma linha e as
ações na outra. "Salvar orçamento" entra na barra com a mesma ação do menu
("Mais opções"), sem endpoint novo: grava rascunho e vai para a lista, com o
pedido em "Em orçamento".
