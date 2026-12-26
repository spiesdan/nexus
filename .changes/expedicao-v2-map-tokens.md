---
impacto: nada_mudou
secao: adicionado
titulo: Tokens de mapa da nova Expedição (18 papéis e 18 pontes, claro/escuro)
---

Declara em `app/globals.css` os 18 papéis de mapa `--map-*` e `--map-state-*` nos dois temas e as 18 pontes `--color-map-*` em `@theme inline`, com teste de contraste em `tests/unit/map-tokens-contraste.test.ts` (texto branco ≥4,5:1 e fill ≥3:1 contra `--map-bg`; rota e rota secundária ≥3:1; rótulo ≥4,5:1 contra todas as superfícies do mapa; anel ≥3:1; `--map-state-queued` escuro `#5f7189`; mesmo conjunto nos dois temas). Ainda não há tela nova usando os papéis; nenhum comportamento visível ao operador mudou nesta fatia. Os tokens vieram adaptados da referência congelada `#1373` em PR novo, sem mergear `#1373/#1374/#1375` e sem trazer renderizador, componente ou e2e da prévia.
