---
impacto: capacidade_nova
secao: adicionado
titulo: Cliente escolhido no pedido e Trocar cliente mostram CNPJ e cidade
---

Depois de escolher o cliente no "Criar pedido", o campo agora exibe abaixo do
nome o CNPJ formatado e a Cidade/UF do contato, e a busca de "Trocar cliente"
na ficha do pedido mostra essas mesmas informações na segunda linha de cada
sugestão (nome, CNPJ, telefone e Cidade/UF, com o nome acessível completo).

CPF nunca aparece como CNPJ: só entra CNPJ válido de 14 dígitos (com dígitos
verificadores conferidos); contatos sem CNPJ ou
sem cidade continuam com a linha só com o que existe, sem "null" nem separador
solto. Quando a cidade/UF está só nos metadados do Mercos, ela também aparece.
