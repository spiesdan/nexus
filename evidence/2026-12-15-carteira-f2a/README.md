# Evidência — Carteira de Clientes, somente leitura (F2a — 15/12/2026)

Capturas reais do app local (dados fictícios de fixture) em 1440x900 e 390x844.
O F1b ainda não está mergeado na base deste PR: as respostas de
`GET /api/v1/contacts`, `GET /api/v1/contacts/cidades` e
`GET /api/v1/contacts/carteira/resumo` foram interceptadas no navegador com o
contrato descrito na descrição do PR (5 contatos fictícios: 3 em Irati/PR,
1 em Irati/SC e 1 sem UF). A casca, a autenticação e as telas são as reais do
worktree `feat/carteira-f2a` rodando com `.env.e2e`.

O cenário `has_more=true` foi medido à parte em 390x844 com 26 clientes fictícios
(25 na primeira página + cursor para a segunda): intercepta as mesmas três rotas
e devolve `meta.has_more=true` na primeira página.

## Capturas

| Arquivo | O que mostra |
|---|---|
| `carteira-1440.png` | 1440x900: aba ativa, filtros, toggle de agrupamento, Irati/PR e Irati/SC separados, tabela desktop com fantasia, CNPJ válido, cidade/UF, telefone, status, última tentativa e próxima ação com “Atrasada”. |
| `carteira-1440-fim.png` | 1440x900 rolado até o fim: Irati/SC e grupo “Sem cidade/UF” presentes, conteúdo rolável até o fim dentro do `main`. |
| `carteira-390.png` | 390x844: cards em coluna única, filtros empilhados, status com texto e ícone, sem overflow horizontal. |
| `carteira-390-fim.png` | 390x844 rolado até o fim: grupo “Sem cidade/UF” com “Sem CNPJ” (CPF nunca vira CNPJ) e “Sem telefone”. |
| `carteira-filtro-1440.png` | 1440x900 com `?cidade=Irati%2FPR&uf=PR&status=contatado`: recorte de 1 cliente, chip de Cidade/UF e Status, contagem e grupo filtrados. |
| `carteira-filtro-390.png` | 390x844 com o mesmo filtro: chips, “Limpar filtros”, contagem e card sem overflow. |
| `carteira-390-has-more-fim.png` | 390x844 com 26 clientes (`Mostrando 25 de 26`), rolado até o máximo: “Abrir ficha” do último card (Cliente 25) e “Carregar mais” inteiros acima do dock fixo, com a folga de 96px abaixo. |

Medições de layout em `medidas.json` (viewport, `scrollWidth`/`clientWidth` de
`html`, `body` e `main`, `scrollHeight` do documento e grupos exibidos):

| Viewport | html/body overflow | documento `scrollHeight` | main `scrollWidth` / `clientWidth` | Grupos |
|---|---:|---:|---:|---|
| 1440x900 | 1440 / 1440 (0) | 900 (viewport 900) | 1200 / 1200 (0) | Irati/PR · 3, Irati/SC · 1, Sem cidade/UF · 1 |
| 390x844 | 390 / 390 (0) | 844 (viewport 844) | 390 / 390 (0) | Irati/PR · 3, Irati/SC · 1, Sem cidade/UF · 1 |
| filtro 1440x900 | 1440 / 1440 (0) | 900 | 1200 / 1200 (0) | Irati/PR · 1 |
| filtro 390x844 | 390 / 390 (0) | 844 | 390 / 390 (0) | Irati/PR · 1 |
| has_more 390x844 | 390 / 390 (0) | 844 | 390 / 390 (0) | Irati/PR · 25 de 26 carregados |

### Clearance do dock em 390x844 (`hasMore390` em `medidas.json`)

O `data-testid="carteira-folga-dock"` tem `height: calc(6rem + env(safe-area-inset-bottom))`
e fica no fluxo de rolagem depois do botão; `lg:hidden` acompanha o `MobileDock`.
No scroll máximo (`scrollTop` 7142 de 7930, `clientHeight` 788):

| Elemento | Retângulo | Centro / `elementFromPoint` | Dock (787..844) |
|---|---|---|---|
| `Carregar mais` | 688..732 | (195, 710) → `button "Carregar mais"` | não sobrepõe; 55px de folga |
| `Abrir ficha de Cliente 25` (último card) | 615..659 | (195, 637) → `span "Abrir ficha"` (dentro do link) | não sobrepõe; 128px de folga |
| Folga do dock | 748..844 (96px) | — | fica atrás do dock, fora do conteúdo útil |

O centro dos dois controles devolve o próprio alvo (não o dock), então ambos são
clicáveis no scroll máximo.

## Testes (focados)

- `tests/unit/carteira-dominio.test.ts`, `carteira-tela.test.tsx`,
  `carteira-cliente-url.test.tsx`, `carteira-hooks.test.tsx`: 36/36.
- `tests/unit/contatos-filtro-cidade.test.tsx` + `navegacao-completude.test.ts`: 8/8.
- `tests/unit/tailwind-tokens.test.ts`, `fragmentos-de-release.test.ts` e
  `evidencia-citada.test.ts`: verdes no fechamento.
- ESLint dos arquivos alterados: 0 erros, 0 avisos; `tsc --noEmit -p
  tsconfig.typecheck.json` (com heap maior): exit 0.

## Limites desta evidência

- Não é o backend real do F1b: o contrato foi exercitado por fixture de rota e
  pelos testes de hook/URL; a integração real depende do merge do F1b.
- Sem medição de tema claro nem de leitor de tela real; axe/contraste ficam
  para o gate da QA.
