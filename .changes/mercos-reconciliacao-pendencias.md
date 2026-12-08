---
impacto: nada_mudou
secao: corrigido
titulo: Reconciliação do Mercos nomeia o pedido sem detalhe e confirma o ausente
---

A rodada diária tentava gravar `sem_detalhe` numa coluna que só aceita
`ausente`, `importado`, `colisao` e `ignorado_sem_itens`; o banco recusava e a
run dizia apenas "não verificado: 1 erro(s) de leitura/escrita", escondendo o
número. Agora o pedido sem detalhe aparece pelo número no motivo, a
reconciliação abre o detalhe só dos ausentes e colisões (reaproveitando o censo,
sem varrer a lista de novo) e uma falha de leitura nomeia o pedido e o motivo,
como "19916: HTTP 429". A rodada com pedido ausente confirmado continua sem se
declarar verificada, e a lista sem data não é tratada como falha: o cartão do
Mercos não traz a data, e a cobertura passa a ser cobrada pelo censo completo,
pelo limite de comparação e pelo limite de páginas.
