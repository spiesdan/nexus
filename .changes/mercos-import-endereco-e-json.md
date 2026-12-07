---
impacto: nada_mudou
secao: corrigido
titulo: Importação do Mercos volta a aceitar pedido novo; diária não morre no JSON
---

O worker do Mercos chamava `faltandoNoEnderecoDeEntrega` sem importar a função.
Todo pedido NOVO caía em `ReferenceError` antes do RPC e o import parou de
trazer pedido desde 04/12. A função agora é importada de `endereco-cliente.mjs`
e um teste reprova se o import sumir.

A rotina diária das 18:00 lia só a última linha do reconciliador, que imprime
JSON indentado — a última linha é `}` e a execução morria com "Unexpected token
'}'". O parser agora tenta o último documento JSON da saída inteira, cobrindo
tanto JSON indentado quanto NDJSON.
