# Clique na parada leva o mapa ao pino — 05/12/2026

Bancada visual (`tests/visual/expedicao/`), componente `MapaRota` real com
dado sintético. Clique na parada 2:

- `clique-1440.png`: mapa centralizado no pino (distância centro ↔ ponta = 0 px),
  popup aberto com o conteúdo atual.
- `clique-390.png`: clique na lista e troca para a aba Mapa; pino no centro,
  popup aberto, mapa ≥ 50vh.

O movimento só acontece na troca de seleção; `prefers-reduced-motion` usa
`jumpTo`. A Carga 062 real é medida pelo QA no SHA.
