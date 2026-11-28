---
impacto: capacidade_nova
secao: adicionado
titulo: A fila da expedição pagina, conta e busca no servidor
---

As listas de cargas e de pedidos elegíveis deixam de parar em 200 itens em
silêncio. A resposta mantém `data` como antes e ganha `meta.total`, `pagina` e
`limite`; a busca é feita no servidor por número, placa, motorista, cliente ou
endereço, e a ordenação é estável para não repetir item entre páginas. Pedido já
em outra carga continua fora da lista de disponíveis e nomeado à parte.

A busca é literal: vírgula, parêntese, aspas, barra invertida e curingas do
`ilike` (`%`, `*`, `_`) não quebram mais a consulta nem mudam o significado do
termo — "cabo, 3m" procura as duas palavras em vez de derrubar a tela.
