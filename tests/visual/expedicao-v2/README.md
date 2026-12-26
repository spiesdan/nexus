# Bancada visual — Expedição v2 (F0)

Ferramentas **isoladas de POC/baseline** em `tests/visual/expedicao-v2/`. Nada aqui
altera a UI de produção `app/app/expedicao` nem o comportamento atual do app.

## O que contém

- `baseline/` — bancada da lista atual (`ExpedicaoClient` com fixtures) + captura do
  `Roteirizador` existente (`tests/visual/expedicao`). Usada para o baseline F0.
- `poc/` — POC limpa da Expedição v2 (Live Ops): mapa como canvas, fila lateral, drawer
  de detalhe/timeline, camadas/legenda, clusters, rota OSRM real em fixture, dois
  renderizadores (Google Maps JS e MapLibre para OpenFreeMap/OSM), adaptador em
  `lib/mapas/provedor.ts` e papéis `--map-*` em `app/globals.css`.
- `build.mjs` — bundle esbuild + Tailwind para a bancada. Injeta
  `process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` em build-time (nunca versionar chave).
- `capture-baseline.mjs` — capturas 1440×900 / 390×844, claro/escuro, do antes.
- `capture-poc.mjs` — capturas e medições da POC (axe, overflow, alvos, fontes, foco,
  interações, fallback OSM).
- `capture-performance.mjs` — comparação OpenFreeMap vetorial × OSM raster (rede, tempo
  até pronto, long tasks, fluidez de pan em Chromium headless/SwiftShader).

## Como rodar

```bash
# 1) build da bancada da POC (a partir da raiz do worktree)
node tests/visual/expedicao-v2/build.mjs poc /tmp/expedicao-v2/poc

# 2) servir a pasta pai (o worker do MapLibre fica ao lado do bundle)
python3 -m http.server --directory /tmp/expedicao-v2 8142

# 3) capturas/medições (outro terminal)
node tests/visual/expedicao-v2/capture-poc.mjs http://127.0.0.1:8142 /caminho/de/saida
node tests/visual/expedicao-v2/capture-performance.mjs http://127.0.0.1:8142 /caminho/de/saida
```

Para a POC com Google Maps real:

```bash
NEXT_PUBLIC_GOOGLE_MAPS_API_KEY="<chave-de-navegador-restrita>" \
  node tests/visual/expedicao-v2/build.mjs poc /tmp/expedicao-v2/poc
```

Sem a chave, o adaptador escolhe automaticamente OpenFreeMap (vetorial) e mostra a faixa
de degradação; `?fallback=osm` é um gancho **de avaliação da F0** (não é controle de UI)
para forçar o piso OSM raster. `?simular=quota` simula o teto de quota quando há chave.

## Fixtures e privacidade

Todos os clientes, pedidos, motoristas e eventos são fictícios. A geometria da rota em
`poc/rota-osrm.json` foi calculada pelo OSRM público em 26/12/2026 (31,8 km / 53 min,
525 pontos) e guarda provedor, distância, duração e horário do cálculo — a tela mostra a
fonte em vez de fingir rua. Nenhum código, estilo, asset ou marca do Fleetbase é usado.
