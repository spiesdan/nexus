---
impacto: nada_mudou
secao: corrigido
titulo: Mapa da rota fica fixo ao rolar em telas grandes
---

Em lg, a coluna do mapa fica sticky abaixo do cabeçalho, com altura limitada
pela viewport e pela lista; o mapa acompanha a rolagem e para no fim da lista,
com o bloco "Fora do mapa" dentro da coluna e rolagem própria, para não
engolir o mapa quando há muitas paradas. Sem piso de 50vh no desktop: listas
curtas encolhem o mapa junto. Em 390 o mapa continua no fluxo, com piso
de 50vh e sem sticky.
