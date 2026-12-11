---
impacto: nada_mudou
secao: corrigido
titulo: Retransmitir carta de correção sem emissor não empilha eventos
---

Antes, cada clique em "Retransmitir" com a configuração fiscal ausente gravava
um evento novo na trilha da nota, mesmo sem nada ter ido à SEFAZ. Agora a
retransmissão recusa na hora, sem gravar evento e sem guardar a chave de
idempotência; a criação da carta continua registrando por que ela ficou local.
