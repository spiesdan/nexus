# Evidência — Pedidos por cidade: homônimos e revisão (22/12/2026)

Capturas do widget real `PainelIndicadores` renderizado pela bancada
`tests/visual/indicadores-cidades/bancada.tsx`, com massa sintética (sem banco nem
Supabase), em 1440 e 390. A massa inclui Irati/PR × Irati/SC, Palmeira/PR ×
Palmeira/SC, a linha RIO NEGRO/SC com `revisar=true`, a linha fundida
"majorvieira" + "Major vieira" com `revisao.variantes` (contrato do #1355) e
"Sem cidade".

| Arquivo | O que prova |
|---|---|
| `homonimos-revisar-1440.png` | Widget completo em 1440: UF em destaque em todas as linhas, selo "municípios diferentes" nos dois pares de homônimos, selo "revisar" e link na linha RIO NEGRO/SC, e link de revisão na linha fundida sem selo. |
| `homonimos-revisar-390.png` | O mesmo widget em 390: cartões empilhados, UF visível em cada linha, selos e links sem overflow horizontal (`scrollWidth` = 390, `body.scrollWidth` = 390). |

Medições no head capturado: axe-core no `#widget-cidades` com 0 violações em 1440
e em 390; `data-homonimo=true` nas quatro linhas de Irati/Palmeira; selo e link
de revisão só em RIO NEGRO/SC (`data-revisar=true`); a linha fundida leva ao link
com as duas grafias (`cidade=majorvieira&cidade=Major+vieira&uf=SC`) e não ganha
selo "revisar".

Reproduzir:

```bash
node tests/visual/indicadores-cidades/build.mjs /tmp/cidades-bench
# abrir /tmp/cidades-bench/bancada.html em 1440 e 390
```
