# Evidência — busca de produto no "Criar pedido" (14/12/2026)

Capturas do app rodando (`next start` sobre o build do branch), com os cinco
produtos de 100L medidos em produção semeados na organização de e2e. O termo
digitado é o do dono: `saco lixo 100`.

| Arquivo | O que prova |
|---|---|
| `busca-1440.png` | Em 1440, com "saco lixo 100": os cinco 100L na lista (613 amarelo, 338 azul, 761 cinza, 336 marrom e 335 colorido), com código, preço e a lista rolável. |
| `busca-390.png` | Em 390, o mesmo termo e o mesmo conjunto, sem overflow horizontal e com o campo ainda visível. |

O e2e `E.11` do `criador-de-pedidos-matriz.spec.ts` é a prova automatizada do
mesmo caminho, mais o código `613` + Enter (leitor de código de barras) e o
vazio com mensagem.
