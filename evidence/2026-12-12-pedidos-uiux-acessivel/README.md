# Pedidos — pacote UI/UX (issue #1229): antes e depois

**Antes:** `7a5f46a7b` (main) · **Depois:** branch `feat/pedidos-uiux-acessivel`
**Dados:** os mesmos 3 pedidos do dia, no mesmo Supabase local (`127.0.0.1:54321`),
cliente fictício `Cliente Pacote UIUX`, três totais (R$ 92,10 · R$ 473,50 ·
R$ 1.289,00). Filtro **Hoje** aplicado nas duas versões.
**Telas:** 1440×900 e 390×844, tema escuro; mais 1440×900 em tema claro.
**Método:** os dois commits rodando em paralelo (`next dev`, portas 3010/3011),
mesma sessão de admin, mesma massa. Medições lidas do DOM, não a olho.

## Medições (DOM)

| Medida | Antes | Depois |
|---|---|---|
| Alvo do checkbox da linha | **13×13** (o próprio input) | **24×24** (rótulo é o alvo; caixa visual 16×16) |
| Checkbox "selecionar o dia" | não existe | 24×24, com `indeterminate` em 1 de 3 |
| Foco de teclado na linha | anel só no link (2 px, offset 2) | **linha inteira: 2 px, offset −2**; link sem anel |
| Fundo da linha selecionada | nenhum | `accent-soft/60`; texto secundário sobe para `text-muted` |
| Contraste — cliente (linha selecionada) | 16,6:1 (escuro) · 16,26:1 (claro) | **14,18:1** · **15,24:1** |
| Contraste — texto secundário (selecionada) | 5,5:1 · 4,69:1 | **4,88:1** · **5,02:1** |
| Atalhos de período | 3 links de texto, sem estado | grupo com `aria-pressed`: **Hoje=true**, Ontem=false, Últimos 7 dias=false |
| Contagem de selecionados | nenhum anúncio | `role=status` + `aria-live=polite` ("1 selecionados", "3 selecionados") |

Os números por cenário estão em `medicoes.json` (duas larguras × dois temas no
antes e no depois). Em 390 px a linha de período fica atrás de "Filtros
avançados", então `aria-pressed` foi medido em 1440; seleção, alvo, foco e
contraste foram medidos nas duas larguras.

## O que cada captura mostra

Todas em `evidence/2026-12-12-pedidos-uiux-acessivel/`:

- `evidence/2026-12-12-pedidos-uiux-acessivel/pedidos-antes-1440.png` — lista sem seleção, 1440, escuro.
- `evidence/2026-12-12-pedidos-uiux-acessivel/pedidos-antes-selecionado-1440.png` — PED-998004 marcado no antes: só o quadradinho muda, 1440, escuro.
- `evidence/2026-12-12-pedidos-uiux-acessivel/pedidos-depois-1440.png` — lista sem seleção, com o checkbox do dia, 1440, escuro.
- `evidence/2026-12-12-pedidos-uiux-acessivel/pedidos-depois-selecionado-1440.png` — PED-998004 marcado: fundo na linha e dia em estado misto, 1440, escuro.
- `evidence/2026-12-12-pedidos-uiux-acessivel/pedidos-depois-dia-inteiro-1440.png` — clique no dia marca os três de uma vez, 1440, escuro.
- `evidence/2026-12-12-pedidos-uiux-acessivel/pedidos-antes-390.png` — lista sem seleção, 390, escuro.
- `evidence/2026-12-12-pedidos-uiux-acessivel/pedidos-antes-selecionado-390.png` — PED-998004 marcado no antes, 390, escuro.
- `evidence/2026-12-12-pedidos-uiux-acessivel/pedidos-depois-390.png` — lista sem seleção, com o checkbox do dia, 390, escuro.
- `evidence/2026-12-12-pedidos-uiux-acessivel/pedidos-depois-selecionado-390.png` — PED-998004 marcado com fundo e dia misto, 390, escuro.
- `evidence/2026-12-12-pedidos-uiux-acessivel/pedidos-antes-1440-claro.png` — lista sem seleção no tema claro.
- `evidence/2026-12-12-pedidos-uiux-acessivel/pedidos-antes-selecionado-1440-claro.png` — PED-998004 marcado no antes, tema claro.
- `evidence/2026-12-12-pedidos-uiux-acessivel/pedidos-depois-1440-claro.png` — lista sem seleção, tema claro.
- `evidence/2026-12-12-pedidos-uiux-acessivel/pedidos-depois-selecionado-1440-claro.png` — PED-998004 marcado com fundo, tema claro.

Os números de cada cenário estão em `evidence/2026-12-12-pedidos-uiux-acessivel/medicoes.json`.

## Limites declarados

- Rodou em `next dev`, não em build de produção, nas duas versões (mesmo motivo
  do artefato original: `next build` não terminava com a máquina carregada). O
  CSS e os componentes são os do produto; o overlay do Next foi ocultado só na
  captura.
- As capturas não usam dado real de cliente: os três pedidos são fixtures
  semeadas para esta prova.
- O tema claro só tem captura em 1440; 390 foi medido no escuro.
