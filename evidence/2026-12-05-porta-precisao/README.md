# Porta e precisão na rota — 05/12/2026

Evidência do FAIL da Carga 062: o pino estava no lugar, mas a lista, o popup e o
detalhe só diziam "Pino confirmado". A bancada visual (`tests/visual/expedicao/`)
monta o componente real com dado sintético; a parada 2 recebeu `geo_fonte:
"entrada"` e `geo_precisao_m: 6`.

- `porta-6m-lista-detalhe-1440.png`: a linha da parada mostra **Porta** e
  **6 m**; ao selecionar, o detalhe mostra `PED-1042 · No mapa · Porta · 6 m`.
- O nome acessível do pino também passa a ser
  `#2 Padaria Trigo Dourado · Porta · 6 m`.

A Carga 062 real, no banco semeado, é medida pelo QA no SHA do PR. Sem número
de precisão, a tela não mostra metro nenhum.
