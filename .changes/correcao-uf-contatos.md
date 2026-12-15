---
impacto: nada_mudou
secao: corrigido
titulo: Correção de UF do contato passa a ter ensaio, prova e reversão
---

A correção automática de UF rodava todo dia às 6:45 sem ensaio, olhava só os
500 primeiros contatos, não respeitava nota fiscal emitida e não deixava
trilha reversível. Homônimos como Irati/SC e Irati/PR nunca apareciam para
revisão, e um contato com NF-e podia ter a UF reescrita.

Agora o gerente abre o ensaio a seco, que varre a base inteira sem escrever,
mostra corrigíveis, homônimos para revisar, barrados por NF-e e o que ficou
fora, e devolve um código do plano. A correção só roda com esse código e
grava um lote reversível: cada contato guarda de/para, a regra e a prova (IBGE
ou ViaCEP), e a escrita repete no banco a barreira de NF-e. Homônimo pode ser
confirmado como está pelo operador, saindo da fila de revisão, e a confirmação
também pode ser desfeita. Correções antigas feitas pelo cron aparecem no
histórico e podem ser revertidas a partir da auditoria, exceto contatos com
nota. O cron antigo deixou de escrever.
