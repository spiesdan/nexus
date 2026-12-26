# Errata v1.3 — catálogo adversarial G2 (C-07) · exchange SSO (`#1381`): segredo de serviço, body estrito, claims e anti-replay

**Data:** 26/12/2026 (UTC) · **Autora:** QA (Liderança · gate técnico) · **Status:** v1.3 publicada; **141 registros = 126 negativos + 14 controles positivos + 1 readiness (`T2-READY-01`)**, todos `PENDENTE`, **0 PASS emitido**; coassinatura de PASS/FAIL segue reservada ao head exato. Produção 5.6.0, dados reais, deploy/tag/release e `#1373/#1374/#1375` intocados.

## 1. O que mudou (e por quê)

**Origem:** PR `#1381` (head `ccd8279a1f97234945c0c3201ccef6e958bf887a`, rebased na `#1377 c2b5ccd3576717762c612112b1f9e762fc1827a9`) adiciona 1 rota real, `POST /api/internal/expedicao/sso/exchange` (`app/api/internal/expedicao/sso/exchange/route.ts`). A rota já estava no manifesto planejado e no mapa planejado; o recorte real foi validado. O contrato hard do endpoint expõe superfícies que os 4 casos anteriores (`ADV-AUTH-04/05/06/13`) não cobriam: auth de serviço dedicada, body estrito/limites, claims de tenant/papel conferidos no banco e corrida concorrente do `jti`.

| ID | Superfície | O que cobre agora |
|---|---|---|
| **ADV-AUTH-15** | auth_iam · negativo | **Auth de serviço do exchange:** sem `x-internal-secret`, valor vazio/errado ou `INTERNAL_SECRET` no lugar do segredo dedicado → `401` uniforme auditado (sem token/sessão/assertion no log); `EXPEDICAO_SSO_SERVICE_SECRET` ausente ou `<32` chars → `503` fail-closed, sem fallback para `INTERNAL_SECRET`; auth antes do body (body inválido + segredo errado → `401`); zero sessão/replay. |
| **ADV-AUTH-16** | auth_iam · negativo | **Body estrito e limites:** `{assertion}` com campos extras `organization_id`/`company_uuid`/`role`/`scope` (um e combinados) → `422` (`.strict()`); `Content-Type` não JSON → `415`; JSON inválido → `400`; corpo `>16 KiB` → `413`; `Cache-Control: no-store`; nenhum campo do body vira tenant/papel; zero sessão/replay/efeito. |
| **ADV-AUTH-17** | auth_iam · negativo | **Claims no banco (tenant/papel):** `company_uuid` divergente de `expedicao_conexoes`, conexão ausente/inativa, membership ausente/não aceita/revogada, papel atual diferente do claim ou escopo trocado → `401` uniforme auditado; zero sessão; vínculo a org+company+user+papel+scope do banco; nenhum cross-tenant. |
| **ADV-AUTH-18** | auth_iam · negativo | **Anti-replay concorrente:** N (`>=2`, ex.: 8) trocas simultâneas da mesma asserção/`jti` válida → exatamente 1 `200` com 1 token/sessão e N−1 `401` auditados como replay; no máximo 1 linha por `jti` em `expedicao_sso_replay`; `jti` global one-time; zero token no log. |

**Ajustes sem mudar tipo/contagem de negativos antigos:**
- `ADV-AUTH-P01` (positivo) passa a declarar `POST /api/internal/expedicao/sso/exchange` em `rotas[]` e exige `200` com token `exs_` só no chamador de serviço, `Cache-Control: no-store`, sessão gravada só como SHA-256 e nenhum token no browser/log.
- `mapa-rotas-g2.json` liga a rota interna a `ADV-AUTH-04/05/06/13/15/16/17/18/P01`; `rotas-planejadas-g2.json` mantém 54 entradas → 57 chaves de cobertura e atualiza a nota para v1.3.
- `fixtures-g2.json` v1.2 (revisão de fixtures; catálogo v1.3) acrescenta a referência `G2_EXPEDICAO_SSO_SERVICE_SECRET` (`service_secret_sso_exchange`), resolvida só no ambiente/cofre; nenhum valor literal. `validar_suite_g2.mjs` (lógica v1.1) **não foi alterado**.

**Recorte real de `#1381`:** `p1-backend/manifesto-rotas-p1-sso.json` (sha256 `9f652e135a9cbe6f099b964d3c871c090199e5188a7656d5d47e41d383b80094`) e `p1-backend/mapa-rotas-p1-sso.json` (sha256 `a1ca2e1a706ff931086a37f5750ff2e33e09a365eb2925f9b95a762a57e9bd39`) têm 1 rota real (`POST /api/internal/expedicao/sso/exchange`) → 1 chave de cobertura, validado `rc=0`. O mapa real ainda lista só `ADV-AUTH-04/05/06/13`; o Backend deve incluir `ADV-AUTH-15/16/17/18/P01` quando regenerar o mapa real completo (o validador não exige que o mapa liste todos os casos, mas o mapa real deve refletir a cobertura). O head rebased trocou a leitura do corpo por `lerCorpoComTeto` (mesmo contrato `413`/`400`) e adicionou limite por identificador no rate limit; compatível com `ADV-AUTH-16`.

Contagem final: **141 registros = 126 negativos + 14 controles positivos + 1 readiness**, 14 superfícies (`auth_iam`: 18 negativos + 1 positivo).

## 2. Hashes (sha256)

| Arquivo | v1.2 (anterior) | v1.3 (atual) |
|---|---|---|
| `casos-g2.json` | `77b37de9a413fae1497daf54b6a7daafb5a9d3e288d76958895afc13d66b6966` | `d0b0ae87b27bec722c0c662c4370d1aad33dfef0689d404865b3000fe4a9034d` |
| `fixtures-g2.json` | `84335fd299b7cc2cab5ffc233c81e4d1b26fb314539dff092ce8a47b8e7f4f37` | `3d27cc209075117bf846eeed4e6b55ff18ee03e861bf68582a11581b20737ec6` |
| `mapa-rotas-g2.json` | `04ab0e6f7d2cf25241013202ff7c7339050143d1e7ecdef7fd6fc39a1b50f0dd` | `9960370daebcc1f12ee2a05e8dc4718e6a7801a9f513245e63b7501fa564611f` |
| `rotas-planejadas-g2.json` | `fb73de4e1208b7e18bef375b1ab01f97235c2aaeb9ba5c15f72d63d8f6a4259e` | `23afc557ff0b7e52ad0b9ac15bd72c88c83ebd0327feaa9abf202e5577a42924` |
| `MATRIZ-ADVERSARIAL-G2.md` | `7a975ee84f0b052383622beaaefe0e15f6dc40051cb4798f10eb0c59f1b45520` | `4dc061a5900c475dbe248308f6d5a28b81b168839c7ce1ca0a1efc5afa158e42` |
| `MAPA-ROTA-TESTE.md` | `c00afe4735f8e07116fdbe03ff66d25b4db7a3cc6e2a4dc15b26bc3c901a738d` | `73a598d65b58ff5a1931fe70f21a6ca4bd07eb2d1c73e99cea3f895c2c4957f1` |
| `validacao-local.txt` | `cc98cfd97c60c8e3629e0099921dac478e85acfcf14a93e1f6fbd0003c4726aa` | `81932495d3cbfd72802153c411933bbf86b17dc9a7deda4ddbbb72fd4a7efc97` |
| `rodadas/README.md` | `1b81b18465656cfc07a2d43db809d7421a3cf6d72fde12675d5b3d13973b1af3` | `07cfb1b51ad3be7cccf7a4cae9a6e19733d03c704f4ce9c39ce82fafecf7c24f` |
| `ERRATA-v1.3.md` (novo) | — | ver `SHA256SUMS` |

**Sem mudança:** `validar_suite_g2.mjs` `21507befc9134f5c647b2be421b0a9a316f06c916118a1f803a185b8fa976c77` · `ERRATA-v1.2.md` `c0b2a3148c22c956bb17bbbd01c17c3429a1499a3d2d2a7721521b211fdf7a81`.

## 3. Validação executada (saída em `validacao-local.txt`)

- `node validar_suite_g2.mjs` (planejado v1.3) → **141 registros/141 `PENDENTE`/57 chaves/`OK estático`**, `rc=0`.
- `--rotas/--mapa` reais de `#1377/#1379` (manifesto `e44ec302d8156f4853c327c792809f578f745d923f14a5e46a1f78daae7b02f3`, mapa `82469375e60aa35a135d9b17f713e663358610954aee4c9c5ffdb3fea872415f`; heads `#1377 c2b5ccd3576717762c612112b1f9e762fc1827a9` com R-1 e `#1379 29bac71f2986f4a76ca165160150bf7601086354` com F-1/F-2/F-3/F-4/F-6) → 1 rota real (`webhook`) → 1 chave, `rc=0`.
- `--rotas/--mapa` reais de `#1381` (manifesto `9f652e13…80094`, mapa `a1ca2e1a…bd39`) → 1 rota real (`exchange`) → 1 chave, `rc=0`.
- Combinado numa cópia temporária fora do repo (2 rotas reais: webhook + exchange) → 2 chaves, `rc=0`.
- `--self-test` → 14 mutações reprovadas, `rc=0`; `--gate` sem rodada → `rc=1`.
- Checagem do gate em rodada sintética temporária (fora do repo, heads fictícios `aaa…`/`bbb…`/`ccc…`, **não é PASS G2**): 141/141 `PASS` com planejado e com o combinado real → `rc=0`; mesma rodada com 1 `NAO_MEDIDO` em `ADV-API-01` → `rc=1` (2 erros).
- `SHA256SUMS` da pasta confere os 11 arquivos.

## 4. O que segue pendente (não medido)

- **Manifesto real completo** (BFF de domínio `/api/v1/expedicao-bff/**`, zona, socket, jobs) e **mapa real completo** (incluindo os novos IDs do exchange); só existem os recortes de `#1377/#1379` (webhook) e `#1381` (exchange). O planejado v1.3 (54 entradas → 57 chaves) é contrato, não medição.
- **Seed executável/idempotente** conforme fixtures (refs `G2_*` só via ambiente, incluindo `G2_EXPEDICAO_SSO_SERVICE_SECRET`), chave/gerador de asserção SSO sintética, configuração fail-closed do exchange (segredo ausente/<32), staging sintético isolado, gate fail-closed C-08, BFF de domínio e correções/higiene do HOLD.
- **CI verde dos heads atuais** (`#1377 c2b5ccd3…`, `#1379 29bac71f…`, `#1380 c5a48889…`, `#1381 ccd8279a…`), revalidação da Segurança para a errata v1.3, sincronização do snapshot do runner (`#1380`) e coassinatura QA + Segurança no head exato.
- **Mudança de hashes:** o runner (`qa/expedicao-p1-g2/catalogo/` em `#1380`) precisa ser sincronizado com v1.3 (141 registros) antes da 1ª rodada; a rodada real exige 141/141 PASS em `--gate --rodada`.
