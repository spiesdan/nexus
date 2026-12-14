---
impacto: nada_mudou
secao: corrigido
titulo: Nota emitida à noite de 31/12 fica na competência certa
---

A competência da nota passou a ser o dia civil do fuso da organização, e não o
dia UTC do servidor. Antes, uma nota emitida a partir das 21h de 31/12/2026 já
era tratada como 2027 e caía um dia antes na regra do IBS/CBS; o mesmo valia
para a virada de qualquer mês no fim do dia.

O app agora manda a competência explícita no pedido ao emissor fiscal, e o
emissor só usa o próprio relógio quando recebe um pedido antigo, sem essa
informação. O contêiner fiscal também passou a rodar no fuso de Brasília para
esse caso de fallback.

Não há nada a configurar: quem já tem a organização com fuso definido continua
com o mesmo fuso, e instalação sem fuso usa São Paulo.
