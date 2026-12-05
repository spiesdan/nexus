---
impacto: nada_mudou
secao: corrigido
titulo: Lista e "Fora do mapa" não sobem mais por cima do mapa da rota
---

O bloco "Fora do mapa" saiu da coluna sticky do mapa no desktop: agora é uma
linha própria acima da grade, fora da altura calculada; no celular continua no
fluxo, abaixo do mapa. A coluna do mapa respeita o piso de 20rem, cresce com a
página quando não cabe no viewport, só fica sticky quando cabe, e a lista rola
no próprio container sem empurrar o mapa. Um e2e mede a interseção dos
retângulos (mapa, lista e "Fora do mapa") em 1440 e 390, com 28, 1 e 0 paradas.
