---
impacto: capacidade_nova
secao: adicionado
titulo: Vínculo verificado entre o telefone do dono e o usuário
---

O sistema passa a conseguir vincular o telefone de uma pessoa ao usuário dela
de forma verificada: o app gera um código curto com prova de identidade no
turno, a pessoa envia o código pelo WhatsApp e o vínculo nasce **pendente de
aprovação** no app. Nada é autorizado antes da aprovação: o vínculo não é fator
de login, não reseta senha e não substitui a verificação em duas etapas.

A mensagem com o código é interceptada antes de virar contato ou conversa, e o
código não fica gravado no histórico, no preview nem no log do canal. Um número
já vinculado a outra pessoa é recusado com a mesma mensagem de qualquer outra
recusa.
