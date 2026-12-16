# Evidência — CNPJ e cidade no cliente do pedido (15/12/2026)

Capturas reais do app local (dados fictícios de e2e), em 1440x900 e 390x844,
antes (`nexus/main` `66678b827`) e depois deste PR. O contato usado é
`0 CNPJ E2E … Mercado Local`, com CNPJ `39.053.344/7001-80`, telefone
`+5547999999999` e `Mafra/SC`.

## Antes

| Arquivo | O que mostra |
|---|---|
| `antes-selecionado-1440.png` | No "Criar pedido", após escolher o cliente, o campo fica só com o nome — sem CNPJ/cidade abaixo. |
| `antes-selecionado-390.png` | O mesmo estado selecionado em 390: só o nome no campo. |
| `antes-trocar-cliente-1440.png` | Na ficha do pedido, "Trocar cliente" lista só o nome do contato. |
| `antes-trocar-cliente-390.png` | A mesma lista de "Trocar cliente" em 390, só com o nome. |

## Depois

| Arquivo | O que mostra |
|---|---|
| `depois-sugestao-1440.png` | Sugestão do "Criar pedido" com nome na 1ª linha e `CNPJ 39.053.344/7001-80 · +5547999999999 · Mafra/SC` na 2ª. |
| `depois-sugestao-390.png` | A mesma sugestão em 390, quebrando dentro do cartão sem overflow horizontal. |
| `depois-selecionado-1440.png` | Após escolher, o campo mantém o nome e aparece `CNPJ 39.053.344/7001-80 · Mafra/SC` abaixo (aria-describedby no campo). |
| `depois-selecionado-390.png` | O mesmo estado selecionado em 390, sem overflow horizontal. |
| `depois-trocar-cliente-1440.png` | "Trocar cliente" na ficha do pedido com nome na 1ª linha e `CNPJ 39.053.344/7001-80 · +5547999999999 · Mafra/SC` na 2ª, achado pela busca por CNPJ. |
| `depois-trocar-cliente-390.png` | A mesma lista em 390, dentro do cartão, sem overflow horizontal. |

## Testes e medições

- E2E real: `tests/e2e/pedido-cliente-cnpj.spec.ts` (2/2 verdes no Chromium
  local em 18/12/2026), com asserção de `scrollWidth <= innerWidth + 1` nos dois
  viewports para sugestão selecionada e para "Trocar cliente".
- Unitário novo: `tests/unit/pedido-cliente-cnpj-selecionado.test.tsx` (7/7) —
  estado selecionado, fallback limpo, CNPJ de 14 dígitos com DV inválido, CPF
  e lixo nunca exibidos, cidade/UF de `source_metadata.mercos`, escolha remota
  persistente, e a lista de "Trocar cliente" com aria-label e troca via PATCH.
- Focados relacionados: `pedido-cliente-cnpj-selecionado`, `pedido-cliente-cidade`,
  `pedido-cliente-fantasia`, `criador-pedido-cliente-do-link` = 46/46 verdes;
  `jornadas-fecham` 8/8 e `evidencia-citada` 77/77 no lote.
- `GET /api/v1/contacts` já devolvia `cnpj`, `tipo_pessoa`, `cidade`, `uf` e
  `source_metadata`; nenhuma rota de backend foi alterada.
