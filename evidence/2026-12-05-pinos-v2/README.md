# Pinos do mapa de rota — v2 (05/12/2026)

Evidência do desenho aprovado em `Shared/nexus-rotas/pinos-v2.md`, medido na
bancada visual dos pinos (`tests/visual/pinos/`), que monta o **componente real**
`MapaRota` com 28 paradas sintéticas (26 no mapa + 2 sem coordenada). Nenhum
dado de cliente.

## Como reproduzir

```bash
node tests/visual/pinos/build.mjs /tmp/pinos
python3 -m http.server --directory /tmp/pinos 8137
node tests/visual/pinos/captura.mjs http://127.0.0.1:8137 ./
```

O script imprime no stdout o alvo de toque medido no DOM, a contagem de pinos e
grupos, o filtro por teclado, o pulso com `prefers-reduced-motion` e o p95 de
quadros durante pan/zoom.

## Prints

| Antes | Depois |
|---|---|
| `antes-1440x900.png` | `depois-1440x900.png` |
| `antes-390x844.png` | `depois-390x844.png` |
| `antes-fora-do-mapa-1440x900.png` | `depois-fora-do-mapa-1440x900.png` |

`depois-agrupado-1440x900.png`: zoom ≤ 10, com a próxima fora do grupo.

## Contraste — luminância relativa (WCAG 2.x), não CSS

| Estado | Cor | Contraste com o texto |
|---|---|---|
| Na fila | `#475569` | 7,58 |
| Próxima | `#2563eb` | 5,17 |
| Em atendimento | `#b45309` | 5,02 |
| Entregue | `#15803d` | 5,02 |
| Problema | `#dc2626` | 4,83 |
| Selo “~” | `#0b1220` em `#f8fafc` | 17,89 |
| Pino vazado “?” | `#334155` em `#f8fafc` | 9,90 |

Todos ≥ 4,5:1. O teste `tests/unit/pinos-mapa-v2.test.ts` recalcula.

## Medições no DOM (headless Chromium, tile OSM)

- Alvo de toque: **44×44** no menor pino; próxima **44×51** (círculo de 40 +
  ponta). Medido em 390×844 e 1440×900.
- Empilhamento: próxima `z=90`, selecionada `z=100` (medido após clique),
  atendimento `40`, problema `30`, fila `20`, entregue `10`, grupo `45`.
- Pulso com `prefers-reduced-motion: reduce`: `animation-name=none`.
- Filtro da legenda por teclado (foco + Enter): 26 → 15 pinos no DOM,
  `aria-pressed=false`.
- Agrupamento: 26 pinos soltos no zoom inicial; 1 grupo + próxima + selecionada
  após 5 cliques de zoom-out (≤ 10).
- Pan/zoom: p95 **33–50 ms** em 1440×900 e **16,7 ms** em 390×844 (Chromium
  headless, software rendering; o número varia com a máquina). Não foi trocada
  a camada de marcadores.

## Não medido / fora deste desenho

- Carga 059 real: o QA mede no SHA do PR, no banco semeado.
- Legibilidade no sol e dentro da cabine; entendimento do ✓/selo sem treino.
- Pino vazado “?” no centro do município: `PontoParadaMapa` não traz município
  nem coordenada da cidade. A ausência aparece hoje na legenda (forma + texto +
  contagem) e no aviso “N de M no mapa”; o desenho do pino está em
  `htmlDoPino` para quando o dado existir.
- Selo “~ distância”: o componente só recebe `precisao`, sem `geo_precisao_m`
  (o CNEFE saiu do produto). O selo sai como “~”; o sufixo de distância existe
  em `aproximadoTexto` para quando houver campo.
