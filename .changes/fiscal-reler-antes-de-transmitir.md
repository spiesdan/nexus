---
impacto: capacidade_nova
secao: adicionado
titulo: Cancelar, reenviar ou corrigir nota confere a situação no fisco antes
---

Antes de cancelar, de devolver uma nota à fila ou de enviar carta de correção, o
sistema agora pergunta à SEFAZ em que situação a nota está e compara com o que
o app tem guardado. Se as duas coisas não batem, a ação é recusada com o motivo
no nome do fisco — por exemplo, "a nota consta cancelada no provedor" ou "a nota
consta autorizada no provedor" — em vez de transmitir em cima de um estado
velho.

Por que isso importa na prática: uma autorização que chegou depois da última
sincronização deixava a nota aparecer como "com erro" e o botão de tentar de novo
mandava uma SEGUNDA nota para o mesmo número. O cancelamento de uma nota que o
fisco já havia cancelado batia na SEFAZ e voltava como rejeição. Nada disso
acontece mais.

Dois casos continuam funcionando do jeito que devem: nota que a SEFAZ não
reconhece pode ser cancelada só no app, e nota que já consta cancelada lá tem o
status local alinhado sem transmitir de novo. Quem não tem emissor fiscal
configurado continua registrando a carta de correção localmente, como antes.
