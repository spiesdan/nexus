---
impacto: nada_mudou
secao: corrigido
titulo: Busca de produto no criar pedido acha por palavra-chave
---

O seletor de produto do "Criar pedido" procurava a frase inteira como trecho
do nome, do código ou da marca: "saco lixo 100" não achava os sacos de 100
litros porque nenhum nome contém essa frase inteira, e o corte em 12 por ordem
alfabética escondia os 100L mesmo quando a pessoa digitava só "saco".

Agora a busca usa a mesma régua por palavras do agente (sem acento, tolerante
a erro de digitação, número exato com sufixo de unidade como 100L e 100un) e
ordena o resultado: código exato ou código de barras (EAN) primeiro, depois
quem casou pelo nome, depois por marca. O limite pedido pela tela é aplicado
depois da ordenação, então o produto certo não é cortado antes de aparecer.
