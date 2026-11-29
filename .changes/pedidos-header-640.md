---
impacto: nada_mudou
secao: corrigido
titulo: Cabeçalho do dia em Pedidos quebra linha em 640/768 antes de estourar
---

Entre 640 e 700 px, a data longa do grupo somada ao resumo podia voltar a
estourar a largura. O pai agora quebra a linha em qualquer largura; a data
continua inteira e o resumo cai para a linha seguinte quando não cabe. Em
1440 continua numa linha só.
