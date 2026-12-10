---
impacto: capacidade_nova
secao: adicionado
titulo: Vínculo verificado entre o telefone do dono e o usuário
---

O sistema passa a conseguir vincular o telefone de uma pessoa ao usuário dela
de forma verificada: o app gera um código curto com prova de identidade no
turno, a pessoa envia o código pelo WhatsApp e o vínculo nasce em estado
**pendente de aprovação** no app. Nada é autorizado antes da aprovação: o
vínculo não é fator de login, não reseta senha e não substitui a verificação
em duas etapas.

A mensagem é `vincular AB12 123456`: um discriminador público identifica a
proposta e o código de 6 dígitos prova a posse. Ela é interceptada antes de
virar contato ou conversa — inclusive em chat `@lid` e no self-chat `fromMe` —,
e o código não fica no histórico, no preview, no log nem na auditoria. O código
aparece uma única vez no app; gerar outro invalida o anterior e o GET nunca o
devolve. Um número já vinculado a outra pessoa é recusado com a mesma mensagem
de qualquer outra recusa.
