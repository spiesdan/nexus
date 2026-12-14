---
impacto: nada_mudou
secao: corrigido
titulo: Coletor do Mercos não chama mais falha de leitura de "0 pedidos"
---

Quando o painel de pedidos do Mercos não renderizava em 30 segundos, o coletor
engolia o timeout e concluía "lista fechada: 0 pedidos", terminando a
importação em sucesso com zero pedidos novos. Os pedidos das últimas horas
ficavam fora sem ninguém saber.

Agora o coletor repete uma vez com timeout maior e, se o painel continuar sem
renderizar, a importação termina em erro com o motivo "painel de pedidos não
renderizou" e o health mostra a importação parada. Se o painel renderizar mas
o parser não ler nenhum cartão, também é erro ("layout do painel mudou"), já
que o Mercos não devolve lista vazia depois da primeira importação — só a
primeira coleta de uma conta sem pedidos pode terminar em zero com sucesso.
