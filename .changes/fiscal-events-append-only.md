---
impacto: nada_mudou
secao: corrigido
titulo: O histórico fiscal não se reescreve mais
---

A trilha de eventos de nota fiscal passou a ser somente de acréscimo: cada
transição é uma linha nova. Antes, o retorno da carta de correção atualizava a
própria linha e apagava o fato de a carta ter existido localmente.

Nada muda no que a tela mostra, exceto o que faltava: a lista continua com uma
linha por carta e agora exibe o motivo quando a SEFAZ recusa, em vez de esconder
o erro atrás do texto original. Duas retransmissões simultâneas da mesma nota
são serializadas: a segunda recebe "em andamento" em vez de virar 573.
