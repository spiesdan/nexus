---
impacto: nada_mudou
secao: corrigido
titulo: Compra feita à noite conta no dia certo no cliente e no radar
---

O dia de um pedido era lido em UTC, enquanto "hoje" vinha do fuso da
organização. Um pedido feito depois das 21h em São Paulo nascia com a data do
dia seguinte, era tratado como "no futuro" e sumia do resumo do cliente, do
radar de recompra e das recomendações por três horas toda noite. Agora o dia do
pedido é o comercial, no fuso da organização, em todas as telas e relatórios que
usam esse histórico.
