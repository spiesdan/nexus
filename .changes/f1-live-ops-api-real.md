---
impacto: nada_mudou
secao: alterado
titulo: Prévia F1 Live Ops passa a ler o mapa e a linha do tempo reais do #1371
---

A prévia atrás de `EXPEDICAO_F1_PREVIEW` passa a usar por padrão os endpoints reais `GET /api/v1/shipments/mapa` e `GET /api/v1/shipments/[id]/timeline` (somente leitura, cookie de sessão/RLS, `cache: no-store`), com o mesmo envelope/estado de erro já exibido pela tela. `EXPEDICAO_F1_FONTE=fixtures` ou `?fonte=fixtures` continua disponível apenas como gancho de avaliação visual/estados com dados sintéticos; a UI antiga e o comportamento de produção seguem intocados (flag desligada = rota 404).
