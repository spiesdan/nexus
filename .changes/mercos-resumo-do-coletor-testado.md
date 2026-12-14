---
impacto: nada_mudou
secao: corrigido
titulo: Alarme de importação parada do Mercos depende de um parser testado
---

O resumo que o coletor imprime (topo da lista e "a importar") passou a ser
lido por uma função pura e testada, em vez de dois `match` soltos no worker.

Não muda o comportamento de quem usa: se as duas frases vierem, o resultado é o
mesmo de antes. O que muda é a garantia. Se a frase do coletor mudar, o parser
deixa de casar, o resumo vira `null`, o corte cai no piso e o aviso de
importação parada fica mudo — foi o defeito de 05/12. Agora o teste cobre a
frase presente, a ausente e a repetida, e a mutação da frase reprova.

A função também guarda a prioridade que o #1247 introduziu: `topo da lista: N`
(máximo de toda a lista) vence o `maior numero N` da página que acionou o corte,
que é sempre menor ou igual ao corte. Uma run antiga, sem a linha do topo,
continua usando o `maior numero`.
