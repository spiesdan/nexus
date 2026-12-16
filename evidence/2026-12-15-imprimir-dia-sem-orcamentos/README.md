# Evidência — "Imprimir o dia" sem orçamentos (15/12/2026)

Capturas reais do app local (dados fictícios de e2e) em 1440x900 e 390x844.
Para controlar o conteúdo do dia sem escrever em produção, a resposta de
`GET /api/v1/commercial-orders?de=…&ate=…` foi interceptada no Playwright com
2 orçamentos (`rascunho` e `em_analise`) e, no cenário misto, 1 pedido real
semeado na base local de e2e (`aprovado`).

## Antes (`nexus/main` `66678b827`)

- `antes-medicao-imprimir-dia.json`: dia só com 2 orçamentos; o clique em
  "Imprimir o dia" navegou e pediu o PDF com os **2 ids de orçamento**
  (`orcamentosNoPdf: 2`). O PDF em si foi interceptado para registrar a URL.

## Depois

| Arquivo | O que mostra |
|---|---|
| `depois-menu-imprimir-1440.png` | Menu "Imprimir" aberto em 1440, com a ação "Imprimir o dia". |
| `depois-menu-imprimir-390.png` | O mesmo menu em 390, dentro da largura sem overflow. |
| `depois-toast-so-orcamentos-1440.png` | Dia só com orçamentos em 1440: aviso "O dia tem apenas orçamentos; nenhum pedido para imprimir." e a tela permanece em `/app/pedidos`. |
| `depois-toast-so-orcamentos-390.png` | O mesmo aviso legível em 390, sem navegar. |
| `depois-medicao-imprimir-dia.json` | Dia misto (2 orçamentos + 1 pedido real): a requisição do PDF levou **somente** o id do pedido (`orcamentosNoPdf: 0`). |

## Testes focados

- `tests/unit/pedidos-imprimir-dia.test.tsx`: 9/9 verdes — orçamentos excluídos,
  todos os outros status preservados, contagem do aviso de 50 apoiada nos
  impressos (30 orçamentos + 55 pedidos avisa 55, não 85), dia só com
  orçamentos não navega nem mexe no filtro, erro da API não navega.
- ESLint sem erros nos arquivos tocados (`app/app/pedidos/_client.tsx`,
  `lib/comercial/eh-orcamento.ts`, teste).
- `pnpm release:conferir` reconhece o fragmento `nada_mudou`/`corrigido`.
