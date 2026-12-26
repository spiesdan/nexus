# Errata v1.2 — catálogo adversarial G2 (C-07) · rota real do webhook e `ADV-WH-08`

**Data:** 26/12/2026 (UTC) · **Autora:** QA (Liderança · gate técnico) · **Status:** v1.2 publicada; **137 registros, 0 PASS emitido** (todos `PENDENTE`); coassinatura de PASS/FAIL segue reservada ao head exato. Produção 5.6.0, dados reais, deploy/tag/release e `#1373/#1374/#1375` intocados.

## 1. O que mudou (e por quê)

| ID | Origem | Correção na v1.2 |
|---|---|---|
| **G-1** | Revisão Segurança `#1379` (`hold-pr1377-pr1379-seguranca.md`, sha256 `307aaee9…1045`) e handoff Backend | A rota real do ingress é `POST /api/v1/expedicao/webhooks/fleetbase/:rota` (segmento dinâmico `[rota]` do Next). O catálogo v1.1, o mapa e o manifesto planejado usavam `POST /api/v1/expedicao/webhooks/fleetbase` sem `:rota`. `rotas[]` de `ADV-WH-01..05,08,09,10,11`, `mapa-rotas-g2.json` e `rotas-planejadas-g2.json` passam à chave com `:rota`; textos `alvo`/`acao`/`esperado` que citavam a rota também. |
| **F-5** | Revisão Segurança `#1379` (achado em `ADV-WH-08`) | O contrato observável aceita payload **sem** `company_uuid` (org/company vêm do endpoint + `expedicao_conexoes`, nunca do payload); `company_uuid` divergente do mapa → `401` auditado e zero efeito; rota inexistente/inativa/sem company mapeada → `404` uniforme; nunca há criação implícita de org/company. `ADV-WH-08` foi reescrito para esses três caminhos, sem mudar a contagem nem o tipo (negativo, `webhooks`). |

`ADV-WH-06/07` permanecem em `/v1/webhook-endpoints` (gestão da zona). `ADV-WH-P01` segue controle positivo com `rotas[]` vazio. Contagem preservada: **137 registros = 122 negativos + 14 controles positivos + 1 readiness**, 14 superfícies. `fixtures-g2.json` e `validar_suite_g2.mjs` **não foram alterados**.

## 2. Hashes (sha256)

| Arquivo | v1.1 (anterior) | v1.2 (atual) |
|---|---|---|
| `casos-g2.json` | `a6645de100d3e6c52346e9c44c921acb53572de1e85e07b03f6b7e86d66b3c4c` | `77b37de9a413fae1497daf54b6a7daafb5a9d3e288d76958895afc13d66b6966` |
| `rotas-planejadas-g2.json` | `4e4c305ab27e55263cdb2a773397b79641dc93606269958d3acb2c0d5b55ffdb` | `fb73de4e1208b7e18bef375b1ab01f97235c2aaeb9ba5c15f72d63d8f6a4259e` |
| `mapa-rotas-g2.json` | `be0d20109219d169d1ed103b1f00d25bb8f557d465adbcdbdd396caec865ade7` | `04ab0e6f7d2cf25241013202ff7c7339050143d1e7ecdef7fd6fc39a1b50f0dd` |
| `MATRIZ-ADVERSARIAL-G2.md` | `9a9364ed22c0f16caee94f7fa31d8b35aea3cd438e0fdbc9a76ad3402e327d4b` | `7a975ee84f0b052383622beaaefe0e15f6dc40051cb4798f10eb0c59f1b45520` |
| `MAPA-ROTA-TESTE.md` | `22363b352dbeca42a1d2f2ae4822ef5bb090244edc8c623e6a970e73bafbd79e` | `c00afe4735f8e07116fdbe03ff66d25b4db7a3cc6e2a4dc15b26bc3c901a738d` |
| `validacao-local.txt` | `aef0af5658d1d2bc7d39ddd71353bc4dc0827890c1be422f01f3a7cc1e145dff` | `cc98cfd97c60c8e3629e0099921dac478e85acfcf14a93e1f6fbd0003c4726aa` |
| `ERRATA-v1.2.md` (novo) | — | ver `SHA256SUMS` |

**Sem mudança:** `fixtures-g2.json` `84335fd299b7cc2cab5ffc233c81e4d1b26fb314539dff092ce8a47b8e7f4f37` · `validar_suite_g2.mjs` `21507befc9134f5c647b2be421b0a9a316f06c916118a1f803a185b8fa976c77` · `rodadas/README.md` `1b81b18465656cfc07a2d43db809d7421a3cf6d72fde12675d5b3d13973b1af3`.

## 3. Validação executada (saída em `validacao-local.txt`)

- `node validar_suite_g2.mjs` (planejado) → 137 registros/137 `PENDENTE`/57 chaves de cobertura/`OK estático`, **`rc=0`**.
- `node validar_suite_g2.mjs --rotas p1-backend/manifesto-rotas-p1-1377-1379.json --mapa p1-backend/mapa-rotas-p1-1377-1379.json` → 1 rota real (`POST /api/v1/expedicao/webhooks/fleetbase/:rota`) → 1 chave, vínculo rota→caso OK, **`rc=0`** (antes: 9 erros de vínculo semântico).
- `node validar_suite_g2.mjs --self-test` → 14 mutações reprovadas, **`rc=0`**.
- `node validar_suite_g2.mjs --gate` sem rodada → **`rc=1`**.
- Checagem do modo gate com rodada sintética temporária (fora do repo, 3 heads fictícios `aaa…`/`bbb…`/`ccc…`, **não é PASS G2**): 137/137 `PASS` com planejado e com manifesto/mapa reais → **`rc=0`**; mesma rodada com 1 `NAO_MEDIDO` em `ADV-API-01` → **`rc=1`** (2 erros).
- `SHA256SUMS` da pasta confere.

**Nota sobre artefato do Backend:** a `nota` interna de `p1-backend/manifesto-rotas-p1-1377-1379.json` ainda menciona a chave antiga como pendência; é texto descritivo, não entra na validação (`validarMapa` lê `rotas[]`). O manifesto/mapa reais do Backend não foram editados pela QA.

## 4. O que segue pendente (não medido)

- **Manifesto real completo** (BFF de domínio `/api/v1/expedicao-bff/**`, zona, socket, jobs) e **mapa real completo**: só existe o recorte real de `#1377/#1379` (1 rota de ingress; `#1377` não adiciona rota). O planejado v1.2 (54 entradas → 57 chaves) é contrato, não medição.
- **Seed executável/idempotente** conforme `fixtures-g2.json` (refs `G2_*` só via ambiente), SSO JWT anti-replay, gate fail-closed C-08, BFF de domínio, correções F-1/F-2/F-3/F-4/F-6 do ingress, CI verde dos heads e lift do HOLD da Segurança.
- **Staging sintético isolado**, execução dos 137 registros, rodada em `rodadas/<AAAAMMDDTHHMMSSZ>-<sha8>/` e coassinatura QA + Segurança de PASS/FAIL no head exato.
- **Mudança de hashes:** o runner de Testes em cópia temporária (`PROVENIENCIA.json`) e qualquer snapshot do catálogo precisam ser re-sincronizados com os hashes v1.2 antes da 1ª rodada.
