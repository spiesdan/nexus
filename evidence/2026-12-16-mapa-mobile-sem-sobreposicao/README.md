# Evidência — mapa do modo motorista não cobre mais os textos no celular (16/12/2026)

Capturas do app local (`next dev`) com o componente real `ModoMotorista`
(`imersivo=false`, rota do painel `/app/expedicao/[id]/motorista`), dados
fictícios de fixture (8 paradas) e MapLibre real carregando o mapa.

**Causa:** o mapa do painel não-imersivo estava em `sticky top-0 z-10` em todos
os tamanhos. No celular (390x844), ao rolar, ele ficava preso no topo e cobria os
cartões (`Rota de hoje`, `0/ 8 entregas`, endereço da parada etc.). Em `lg+` o
sticky foi mantido como estava; abaixo de `lg` o mapa passou a ficar no fluxo
normal (`lg:sticky lg:top-0 lg:z-10`).

## Capturas

| Arquivo | O que mostra |
|---|---|
| `antes-390x844-topo.png` | 390x844 no topo: mapa 57..395 seguido dos cartões. |
| `antes-390x844-meio.png` | 390x844 com scroll no meio: mapa sticky 24..362 cobrindo “LTDA”, endereço e botão do cartão da parada. |
| `depois-390x844-topo.png` | 390x844 no topo: mesmo desenho inicial. |
| `depois-390x844-meio.png` | 390x844 no mesmo scroll: mapa já rolou para fora (só a borda inferior aparece); “Rota de hoje”, “0/ 8 entregas”, endereço e ações legíveis, zero sobreposição. |
| `antes-1440x900-topo.png`, `antes-1440x900-meio.png` | 1440x900 antes: layout preservado. |
| `depois-1440x900-topo.png`, `depois-1440x900-meio.png` | 1440x900 depois: idêntico ao antes (sticky mantido em `lg+`). |

## Medições (`medidas.json`)

Detector: texto visível (descontando recorte de ancestrais com overflow) cujo
ponto central devolve mapa/canvas via `elementFromPoint`, fora do mapa.

| Viewport / scroll | Antes (textos cobertos) | Depois |
|---|---:|---:|
| 390x844 · 0 | 0 | 0 |
| 390x844 · 25% | 2 (`Rota de hoje`, `8 paradas pela frente.`) | 0 |
| 390x844 · 50% | 5 (`Rota de hoje`, `0/ 8 entregas`, `8 paradas pela frente.`…) | 0 |
| 390x844 · 100% | 3 (endereço, aviso do mapa, `8 paradas`) | 0 |
| 1440x900 · 0 / 25% / 50% / 100% | 0 / 1 / 5 / 6 | 0 / 1 / 5 / 6 (inalterado) |

O mapa continua com pan/zoom, pinos e popups (mesmo `MapaRota`/MapLibre); a
única mudança é o wrapper deixar de ser sticky abaixo de `lg`. O modo imersivo
do entregador (`mapa("100%", true)` em `absolute inset-0`) não foi alterado.
