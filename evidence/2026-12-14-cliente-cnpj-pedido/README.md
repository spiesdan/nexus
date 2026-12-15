# Evidência — CNPJ no seletor de cliente do "Criar pedido" (14/12/2026)

Capturas do app rodando com o contato real de e2e `0 CNPJ E2E … Mercado Local`
(CNPJ `39.053.344/7001-80`, telefone `+5547999999999`, `Mafra/SC`), encontrado
ao digitar o CNPJ formatado no campo de cliente.

| Arquivo | O que prova |
|---|---|
| `cliente-cnpj-1440.png` | Em 1440, o campo com `39.053.344/7001-80` e a sugestão com o nome na 1ª linha e `CNPJ 39.053.344/7001-80 · +5547999999999 · Mafra/SC` na 2ª. |
| `cliente-cnpj-390.png` | Em 390, o mesmo contato e a mesma linha de CNPJ/telefone/cidade, com a sugestão quebrando dentro do cartão sem overflow horizontal. |

O spec `tests/e2e/pedido-cliente-cnpj.spec.ts` também prova, no mesmo fluxo:
busca local por CNPJ formatado, só dígitos e trecho de 8 dígitos; contato do
Mercos com `cnpj` nulo e CNPJ em `source_metadata.mercos.documento` resolvido
no servidor; e busca remota recebendo o texto digitado cru em `?search=`.
