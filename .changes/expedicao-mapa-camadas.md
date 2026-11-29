---
impacto: nada_mudou
secao: corrigido
titulo: O cartão do mapa não cobre mais o cabeçalho da carga no celular
---

No celular, com paradas sem coordenada, o cartão "0 de 3 no mapa" aparecia por
cima do título da carga, e a faixa de distância/tempo cobria a barra de abas.

A causa era de camada, não de conteúdo: os avisos do mapa são posicionados por
cima do desenho, mas o nível que os contém não fechava o próprio contexto de
pilha — então eles subiam acima do cabeçalho fixo da página. Agora o mapa fecha
o contexto, como o próprio contêiner do mapa já fazia.
