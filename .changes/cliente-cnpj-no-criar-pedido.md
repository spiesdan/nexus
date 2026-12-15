---
impacto: capacidade_nova
secao: adicionado
titulo: Cliente no Criar pedido mostra CNPJ e cidade e busca por CNPJ
---

Na busca de cliente do "Criar pedido", cada sugestão agora mostra o CNPJ
formatado junto ao telefone e à Cidade/UF, e o vendedor pode procurar o cliente
digitando o CNPJ formatado ou só os dígitos — o contato criado na hora no
diálogo de novo cliente também já entra com o CNPJ.

Contatos sem CNPJ continuam com a segunda linha só com o que existe, sem
"null" nem separador solto. CPF nunca aparece nessa lista; quando o CNPJ veio
do cadastro do Mercos e está só nos metadados, ele é lido de lá e formatado do
mesmo jeito.
