---
impacto: nada_mudou
secao: corrigido
titulo: Boleto com um prazo só passa a vencer no prazo, não na emissão
---

Condições como "BOLETO 30 DIAS" e "BOLETO 14 DIAS" têm um número só, e o
gerador de contas a receber lia isso como à vista: o título nascia com
vencimento na data do pedido, sem somar o prazo. Agora boleto, prazo e agendado
com um número seguido de "dias" viram uma parcela no prazo combinado. O que não
é prazo (à vista, PIX, cartão, "BOLETO 3X", "28 dias" solto) continua igual.
Vale só para títulos gerados daqui para frente: nada é reescrito.
