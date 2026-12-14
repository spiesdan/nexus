---
impacto: nada_mudou
secao: corrigido
titulo: Correção de UF do contato ganha uma régua pura e testada
---

A decisão de corrigir a UF do contato saiu de uma função que misturava leitura
do banco e regra e virou um planejador puro, com 38 testes: nome único do IBGE,
CEP para desempatar homônimo (Irati/PR × Irati/SC), UF vazia pelo nome, contato
anonimizado/mesclado fora e NF-e viva/emitida barrada.

Não muda o comportamento de quem usa ainda: a rota, a migration e a troca do
cron que escreve às 6:45 entram no PR seguinte, no mesmo push. O que muda agora
é a garantia de que o ensaio a seco e a escrita vão usar a mesma régua.
