---
impacto: capacidade_nova
secao: adicionado
titulo: Nota do Simples com o IBS/CBS real a partir de 2027
---

O emissor passou a saber escrever o grupo do IBS/CBS da reforma para quem é do
Simples: o `gTribSN`, com o `cAtivSN` do item e a alíquota efetiva do mês, e o
`gIBSCBS` para quem optou pelo regime regular. A classificação vem por item
(000001 na venda comum, 200035 nos produtos de higiene e limpeza), então uma
mesma nota pode misturar as duas.

A alíquota do Simples não é um número digitado uma vez: é a efetiva do DAS
(RBT12, anexo e faixa) vezes a partilha do ano, guardada por mês com a memória
de cálculo. Sem a linha daquele mês, a nota de 2027 continua saindo sem o grupo
e com aviso, em vez de repetir a alíquota do mês anterior.

O bloco de teste de 2026 (cClassTrib 000001 com 0,10%/0,90%) não atravessa a
virada: ligá-lo numa competência de 2027 é recusado, e a nota omite o grupo com
aviso. Nada muda para quem ainda não configurou o RTC.

O código de atividade do Simples (`cAtivSN`) passou a ser conferido também no
emissor, não só na tela: 05–09 são de serviço e a nota de mercadoria os recusa
com a mesma frase do app, no lugar de falhar depois, no leiaute.
