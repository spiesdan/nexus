---
impacto: nada_mudou
secao: corrigido
titulo: Emissão de NF-e aceita nome de cliente acima de 60 caracteres
---

A venda avulsa travava com **“Too big: expected string to have <=60 characters”**
quando o cliente do cadastro tinha nome acima de 60 caracteres, mesmo com a
nota podendo ser emitida: o corte em 60 já acontecia na montagem do XML, na
SEFAZ. O limite do contrato passou a ser 200 (o teto do CRM) e a emissão segue
normal; o cadastro e o snapshot da nota mantêm o nome completo.

Todos os limites de texto dos dados fiscais da emissão ganharam mensagem em
português nomeando o campo, em vez do texto padrão do Zod em inglês. Quando o
nome passa de 60, a tela avisa que a nota fiscal usará os primeiros 60
caracteres, que é o que o DANFE/XML leva por exigência da SEFAZ.
