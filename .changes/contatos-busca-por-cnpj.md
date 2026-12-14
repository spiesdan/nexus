---
impacto: nada_mudou
secao: corrigido
titulo: Busca de contatos encontra CNPJ com ou sem pontuação
---

A busca da lista de contatos procurava o termo só em nome, fantasia, e-mail e
telefone. Quem digitava um CNPJ, com ou sem máscara, não encontrava o contato.

Agora o CNPJ de 8 a 14 dígitos (exceto 11 dígitos, que continuam sendo CPF ou
telefone) também é procurado na coluna de CNPJ e, quando completo, no documento
guardado pela importação do Mercos. A busca por CPF e telefone não mudou.
