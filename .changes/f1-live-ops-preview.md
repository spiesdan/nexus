---
impacto: nada_mudou
secao: adicionado
titulo: Prévia F1 da Expedição v2 (Live Ops) atrás da flag EXPEDICAO_F1_PREVIEW
---

Habilita a rota `/app/expedicao/preview` somente quando `EXPEDICAO_F1_PREVIEW=1`: console Live Ops somente leitura com mapa agregado (Google Maps quando houver chave, degradação automática para OpenFreeMap/OSM), fila paginada com busca e filtros do contrato B1, drawer de detalhe com linha do tempo e estados honestos (carregando, erro com Tentar novamente, vazio legítimo, filtro sem resultado). A tela roda dentro da casca real, usa os tokens `--map-*`/`--map-state-*` e fixtures no formato do contrato B1 enquanto o endpoint do Backend não está na main; a UI antiga de `/app/expedicao` e o comportamento de produção seguem intocados (flag ausente = rota 404).
