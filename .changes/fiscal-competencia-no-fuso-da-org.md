---
impacto: nada_mudou
secao: corrigido
titulo: Nota emitida à noite de 31/12 fica na competência certa
---

A competência da nota passou a ser o dia civil do fuso da UF do emitente — o
mesmo fuso que o emissor usa no `dhEmi` —, e não o dia UTC do servidor. Antes,
uma nota emitida a partir das 21h de 31/12/2026 já era tratada como 2027 e caía
um dia antes na regra do IBS/CBS; o mesmo valia para a virada de qualquer mês no
fim do dia. Uma filial no Amazonas (UTC−4) e uma matriz em São Paulo (UTC−3)
classificam a mesma hora de forma diferente, e quem manda é o estabelecimento
que emite.

O app agora manda a competência explícita no pedido ao emissor fiscal. O fuso
da organização (`organizations.timezone`) só entra quando a UF do emitente falta
ou não está no mapa; o emissor só lê o próprio relógio quando recebe um pedido
antigo, sem essa informação, e aí também usa a UF. O contêiner fiscal passou a
rodar em America/Sao_Paulo, que é o padrão quando nem a UF nem a data vêm no
pedido.

Não há nada a configurar: quem já tem a organização com fuso definido continua
com o mesmo fuso como reserva, e instalação sem UF e sem fuso usa São Paulo.
