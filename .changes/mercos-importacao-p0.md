---
impacto: nada_mudou
secao: corrigido
titulo: Import do Mercos volta a criar pedido novo e não morre por um pedido
---

O worker chamava `faltandoNoEnderecoDeEntrega()` sem importar a função: todo
pedido novo estourava `ReferenceError`, o laço morria e o run terminava como
`worker` — em produção, nenhum pedido criado desde 04/12.

A validação e a chamada do importador foram para um módulo próprio, que importa
a função explicitamente e tem teste estático contra identificador solto. O laço
agora isola erro por pedido: um pedido com problema vira uma linha do relatório
com número e motivo, e os seguintes continuam.
