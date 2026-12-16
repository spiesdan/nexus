# Evidência — filtro de cidade em Clientes ao voltar do cliente (15/12/2026)

Capturas reais do app rodando com o banco local de e2e, no fluxo do gestor:
filtrar por `Ribeirão Preto/SP`, abrir o cliente, voltar pelo botão **Voltar**
da tela de detalhe, recarregar a lista, voltar pelo navegador, remover o filtro
e entrar de novo em Clientes pelo menu.

| Arquivo | O que prova |
|---|---|
| `lista-filtrada-1440.png` | Em 1440, o seletor Cidade em `Ribeirão Preto/SP`, o chip `Cidade: Ribeirão Preto/SP` e a lista com só o cliente daquela cidade; a URL carrega `cidade=Ribeir%C3%A3o+Preto%2FSP`. |
| `detalhe-voltar-1440.png` | Em 1440, o detalhe do cliente aberto a partir da lista filtrada com o link **Voltar** no topo, apontando para a lista com o filtro. |
| `lista-apos-voltar-1440.png` | Em 1440, de volta à lista pelo **Voltar** do detalhe: o seletor e o chip continuam com `Ribeirão Preto/SP` e a lista segue filtrada. |
| `lista-filtrada-390.png` | Em 390, o mesmo filtro aplicado no celular, com o seletor/chip e a linha do cliente visíveis, sem rolagem horizontal. |
| `detalhe-voltar-390.png` | Em 390, o detalhe com o link **Voltar** visível no topo, sem rolagem horizontal. |
| `lista-apos-voltar-390.png` | Em 390, a lista filtrada preservada depois do **Voltar** do detalhe. |
| `lista-sem-filtro-390.png` | Em 390, depois de remover o chip, o seletor volta para `Todas as cidades` e a lista mostra os dois clientes sem filtro. |
| `lista-sem-filtro-1440.png` | Em 1440, de volta pelo menu depois de sair para Pedidos: seletor em `Todas as cidades` e lista completa, sem filtro herdado. |

O spec `tests/e2e/filtro-cidade-clientes.spec.ts` também prova, no mesmo fluxo:
voltar pelo navegador, recarregar a lista com `?cidade=` preservando o filtro,
remoção pelo chip e a URL codificando acento e barra em UTF-8.
