# BFF de Cargas do console — Recorte 1 (Fase 1 leitura)

**Versão:** `cargas-f1-v1` · **Data:** 02/01/2027 · **Base:** `spiesdan/nexus` `main` `76fe700e` (v5.10.1) · **Escopo:** Recorte 1 aprovado pelo CTO no `plano-paridade-cargas-console-20270102.md` (leitura + mapa/rota). **Sem migration, sem escrita/criação, sem UI, sem zona/MySQL.**

## 1. Rotas

| Rota | O quê |
|---|---|
| `GET /api/v1/expedicao-bff/cargas` | Lista paginada de cargas (`shipments`) da organização da sessão. |
| `GET /api/v1/expedicao-bff/cargas/:id` | Detalhe da carga: cabeçalho, itens (`shipment_orders` + pedido/cliente) e resumos de itens/rota/publicação. |
| `GET /api/v1/expedicao-bff/cargas/:id/rota` | Leitura pura da rota/paradas da carga (mesmo conteúdo de `GET /api/v1/shipments/[id]/rota`), para o mapa/rota do console. |

As rotas `GET /api/v1/expedicao-bff/cargas/:id/{mapa,enderecos,...}` e os complementos P4.1 continuam servidos **same-origin** pelo BFF: o mapa (`/mapa`) devolve os bytes direto do servidor (Google Static Maps só no servidor, com fallback SVG OSM/OpenFreeMap e atribuição) e **nenhuma chave Google vai ao browser**; `/enderecos` devolve paradas/endereço/CNEFE/`order_ids` + metadado do mapa. Ver §6 para a numeração pino ↔ parada e a polyline da rota salva. **Não** há `POST /cargas`, `PATCH`, `DELETE`, `POST .../otimizar` nem `POST .../distribuir` neste recorte (escrita = Recorte 2; roteirizador = P2-B).

## 2. Autenticação, tenant e headers

- Sessão de console via `autenticarConsole({ escopo: "expedicao:read" })` (cookie opaco `nexus_session` ou cookie Supabase; mesmas regras do BFF P4.1/G2). Sem sessão → `401`; sem o escopo → `403 forbidden_role`; Bearer/API key em rota de console → `403`; sessão suspensa/revogada/expirada → `401`; org suspensa → `403 tenant_suspended` (comportamento do guard).
- **Tenant sempre da sessão** (`sessao.organizationId`). Nenhuma query aceita `organization_id`/tenant vindo de header, query ou corpo: header de tenant → `400 invalid_request` (guard); parâmetro de tenant/desconhecido em query → `422 validacao` (allowlist estrita do handler).
- Toda query às tabelas tenant-aware leva `.eq("organization_id", organizationId)`; todas as tabelas do schema Nexus, sem zona/MySQL.
- Headers em **todas** as respostas: `Cache-Control: no-store, private`, `Pragma: no-cache`, `X-Content-Type-Options: nosniff`, `X-Request-Id: <uuid>`. Sem CORS. Sem log de query, corpo, token ou PII.
- Envelope de sucesso: `{ data, meta?: { gerado_em } }` (`ok()`); erro: `{ error: { code, message } }` (`fail()`), sem stack/SQL/eco de valor.

## 3. Lista — `GET /cargas`

Query estrita (allowlist case-sensitive, sem repetição; qualquer outra chave/valor inválido → `422 validacao` sem tocar o banco):

| Chave | Regra |
|---|---|
| `status` | Um de `STATUS_DA_CARGA`: `montando`, `em_rota`, `concluida`, `cancelada`. |
| `de` / `ate` | `YYYY-MM-DD` civil válido, interpretado na janela do dia em **`America/Sao_Paulo`** e aplicado em `shipments.created_at` (`>= de` e `< início do dia seguinte a ate`). |
| `busca` | Número exato da carga: `3`, `003`, `Carga 003`, `#3` (case-insensitive, 1–9 dígitos, `>= 1`). Outro valor → `422`. |
| `pagina` | Inteiro `>= 1` (default `1`). |
| `por_pagina` | Inteiro `1..100` (default `50`). |

- Ordem: `created_at desc, id desc`.
- **Teto de leitura:** no máximo `200` linhas (`limite: 200` anunciado no envelope); o `total` é sempre o real (`count: "exact"`). Páginas cujo início passa do teto retornam `cargas: []` mantendo `total`, `pagina` e `por_pagina`.
- Resposta `data`:
  ```json
  {
    "cargas": [{
      "id": "uuid", "numero": 3, "placa": "ABC1D23", "veiculo_tipo": "VUC",
      "motorista_nome": "…", "status": "em_rota",
      "created_at": "ISO", "updated_at": "ISO",
      "rota_em": "ISO|null", "rota_versao": 0,
      "started_at": "ISO|null", "finished_at": "ISO|null", "saida_prevista": "HH:MM|null"
    }],
    "total": 1, "pagina": 1, "por_pagina": 50, "limite": 200,
    "opcoes": { "status": ["montando", "em_rota", "concluida", "cancelada"] }
  }
  ```
  `meta.gerado_em` (ISO) acompanha a resposta.

## 4. Detalhe — `GET /cargas/:id`

- Aceita **UUID Nexus** de `shipments` ou id de correspondência (`manifest_...`) resolvido em `expedicao_correspondencia` (`entidade='carga'`, escopado à org) via `resolverCargaNexusId`.
- Qualquer query → `422 validacao` sem tocar o banco.
- Id inválido, inexistente ou de outra organização → **404 uniforme** (`{"error":{"code":"not_found","message":"Carga não encontrada."}}`, mesmos headers), sem revelar qual caso falhou.
- Resposta `data`:
  - `carga`: `id, numero, status, placa, veiculo_tipo, motorista_nome, origem_endereco, origem_lat, origem_lng, retornar_origem, tempo_parada_min, distancia_m, duracao_s, rota_em, rota_versao, rota_versao_confirmada, rota_confirmada_em, saida_prevista, started_at, started_by, finished_at, created_at, updated_at` (sem `organization_id`, sem `rota_geojson`).
  - `itens`: `shipment_orders` ordenados por `sequencia asc, id asc`, no contrato canônico `PedidoNaCarga`: `{ id, order_id, sequencia, status, separado_em, reconferir_em, reconferir_motivo, pedido: { numero, numero_mercos, cliente_nome, endereco_entrega, total_cents, status } }`. `cliente_nome` = contato vinculado (`fantasia → display_name → name`); sem nome utilizável ou sem vínculo, cai no snapshot `commercial_orders.cliente_nome`.
  - `resumo`: `{ total_pedidos, na_carga, em_rota, em_atendimento, entregues, devolvidos }`.
  - `rota`: `{ versao, em, versao_confirmada, confirmada_em, tem_geometria, distancia_m, duracao_s }` (`tem_geometria` = `rota_geojson` gravado não nulo; a geometria completa sai em `/rota`).
  - `publicacao`: `{ status, primeira_publicacao, iniciada_em, finalizada_em }` (`primeira_publicacao` = `started_at == null && status == "montando"`).
- Falha de leitura → `500 internal_error` genérico (`Não foi possível carregar a carga.`), sem detalhe.

## 5. Rota/paradas — `GET /cargas/:id/rota`

- Leitura pura (GET); qualquer query → `422 validacao`; id inválido/inexistente/outra org → mesmo **404 uniforme**; falha de leitura → `500 internal_error` genérico.
- Carga sem rota salva/geometria (`rota_geojson: null`, `rota_versao: 0`, sem posições/versões) → **`200`** com `carga.rota_geojson: null`, `paradas` presentes, `ultima_posicao: null`, `distribuicao: null` e `historico_rotas: []` — nunca `500`.
- Reusa `carregarCargaComParadas` (`app/api/v1/shipments/[id]/rota/_carga.ts`, todas as consultas filtram `organization_id`) com o client administrativo do BFF, e anexa `shipment_positions` (última posição) e `shipment_route_versions` (últimas 20 + distribuição ativa com `veiculos`), exatamente como `GET /api/v1/shipments/[id]/rota`.
- Resposta `data`: `{ carga, itens, paradas, google_checks, ultima_posicao, gps_sem_sinal_minutos, rota_versao, distribuicao, historico_rotas }`.
- Sem `POST` de otimização/distribuição/ordem — roteirizador é P2-B, fora deste recorte.

## 6. Erros e escopo

| Situação | Resposta |
|---|---|
| Sem sessão / sessão inválida | `401 unauthenticated` |
| Sessão sem `expedicao:read` / Bearer em rota de console | `403 forbidden_role` |
| Header de tenant | `400 invalid_request` |
| Query fora da allowlist/valor inválido/repetição/caixa errada/data inválida/busca não numérica | `422 validacao` |
| Query no detalhe ou na rota | `422 validacao` |
| Carga inexistente, id inválido ou de outra organização | `404 not_found` uniforme (`Carga não encontrada.`) |
| Falha de leitura no banco | `500 internal_error` genérico |

**Fora do escopo (não fazer neste PR):** escrita/criação de carga e mutações de itens/status (Recorte 2), roteirizador P2-B, telas/console (Frontend/zona), gate de flag/allowlist nas rotas do BFF (follow-up de Segurança; a porta/context/bootstrap já têm o gate), espelho Fleetbase/MySQL (P2-A/B). Sem regra de negócio no cliente; sem migration.

## 6. Mapa e endereços (reuso P4.1 — numeração e polyline)

- **Numeração pino ↔ parada:** `rotulo` é o **índice 1..N da parada em `/enderecos.itens`** (ordem de `sequencia`), preservando lacunas: paradas 1 e 3 com coordenada e 2/4 sem → mapa com pinos `1` e `3` (nunca `1` e `2`). Parada sem coordenada continua na lista com o seu número, só não vira pino. O mesmo rótulo vale para o SVG do fallback e para `label:` do Static Maps (`/mapa` e o `mapa` do envelope de `/enderecos` usam os mesmos pontos rotulados e a mesma chave de cache).
- **Polyline da rota salva:** `/mapa` desenha `shipments.rota_geojson.geometria` (`[lng, lat]`) na mesma imagem same-origin — `path=` no Google Static Maps (server-side, com a chave do dono) e `<path data-rota="1">` no SVG OSM de fallback (halo branco + traço azul, enquadramento incluindo a rota) —, o que permite ao console usar só `<img src="/api/v1/expedicao-bff/cargas/{id}/mapa">` sem mapa em JS. Sem rota salva, geometria vazia/inválida (< 2 pontos) ou `rota_geojson` nulo → imagem sem polyline (nunca 500). Geometria longa é amostrada no `path=` para caber no limite prático de URL do Static Maps.
- **Sem coordenadas:** se nenhuma parada tem coordenada (e não há rota salva), `/mapa` responde 200 com o SVG "Sem posições recebidas" (nunca quebrada); a UI não renderiza `<img>` quando todas as paradas de `/enderecos` estão sem latitude/longitude. Com rota salva e sem paradas geocodificadas, o SVG ainda desenha a rota.
- **Chave Google:** só em `EXPEDICAO_GOOGLE_MAPS_SERVER_KEY` no servidor; nunca em resposta, SVG, headers, log ou browser.
- **`/cargas/[id]/rota`** (leitura pura) continua devolvendo `carga.rota_geojson`, `rota_versao`, `paradas`, `ultima_posicao`, `distribuicao` e `historico_rotas`.
