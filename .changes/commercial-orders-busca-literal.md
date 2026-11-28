---
impacto: nada_mudou
secao: corrigido
titulo: A busca de pedidos procura o que foi digitado, sem quebrar na vírgula
---

A busca da lista de Pedidos (e a mesma busca usada pela paleta ⌘K e pelo
agente) tratava `%`, `*` e `_` como curinga e deixava a vírgula do texto virar
separador de condição. "50%" filtrava qualquer coisa começando com 50 e um nome
como "SILVA, MARIA" derrubava a consulta. Agora cada palavra é procurada como
texto literal e as palavras são combinadas com E — "cabo, 3m" acha o pedido que
tem as duas. O formato da resposta não muda: só o filtro.
