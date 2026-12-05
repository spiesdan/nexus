---
impacto: nada_mudou
secao: alterado
titulo: Ordem de entrega sai por distância a partir da base
---

O botão primário do roteirizador ("Ordenar paradas"/"Otimizar rota") passa a
calcular a ordem radial a partir da base — da parada mais perto para a mais
longe (haversine) — em vez do caminho mais curto (TSP). O TSP continua
explícito em "Outras formas de calcular" como "Caminho mais curto (TSP)", e o
selo do cálculo diz "por distância a partir da base" por padrão. Carga salva
com modo `tsp` mantém o modo até recalcular; sem base, o servidor segue
recusando com 422. Parada sem coordenada continua fora do cálculo, no fim.
