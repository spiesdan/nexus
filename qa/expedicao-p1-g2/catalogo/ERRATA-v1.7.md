# Errata v1.7 — BFF de domínio `/api/v1/expedicao-bff/**` (PR `#1382`): A-03b própria (`ADV-API-21`) e rotas reais em `rotas[]`

**Data:** 26/12/2026 (UTC) · **Autora:** QA (Liderança · gate técnico) · **Status:** catálogo v1.7 publicado; **144 registros = 129 negativos + 14 controles positivos + 1 readiness (`T2-READY-01`)**, todos `PENDENTE`, **0 PASS emitido**, **0 rodada real**. Produção 5.6.0, dados reais, deploy/tag e `#1373/#1374/#1375` intocados. Delta v1.7 aguarda revalidação da Segurança; HOLD do `#1382` segue mantido (achados de código F-1..F-5).

## 1. Origem

- Pedido do Tech Lead (26/12/2026) com base na proposta do Backend [`p1-backend/proposta-catalogo-g2-bff-20261226.md`](../../p1-backend/proposta-catalogo-g2-bff-20261226.md) (`40f25f1c…69b8b`), manifesto real `p1-backend/manifesto-rotas-p1-bff.json` (`84427502…359a9`, 7 rotas em `/api/v1/expedicao-bff/**`, head `cf50641b…`) e mapa real `p1-backend/mapa-rotas-p1-bff.json` (`2f19bff5…092a`).
- HOLD de Segurança no `#1382` (`evidencias-p1-seguranca/hold-pr1382-seguranca.md`, `d0bb3549…537f`): evidência/CI íntegros, mas mapa canônico v1.6 dava `rc=1` por 19 vínculos semânticos; a v1.7 fecha `rc=0`. O HOLD permanece por achados de código (F-1 proxy 401 antes das rotas, F-2 RBAC de `members`, F-3 CHECK do token, F-4 bucket `expedicao-provas`, F-5 retenção L5) e não há PASS/FAIL de gate.

## 2. O que mudou

- **`casos-g2.json` (144 registros):**
  - Novo caso **`ADV-API-21`** (superfície `api_v1_int_v1`, negativo, A-03b), rota real `GET /api/v1/expedicao-bff/orders/:id`: token curto de usuário Fleetbase (15–30 min, TTL 900..1800 s) preso a org/company/usuário/papel/escopo, cifrado AES-256-GCM em `expedicao_bff_tokens_fleetbase`, só no servidor do BFF; uso próprio `200`, outra company `404` uniforme, expiração/logout/revogação/remoção imediatas (`401/403`), tenant por header/query/body rejeitado (`400/422`), zero token em resposta/log/auditoria/Sentry/browser, sem senha/OTP/self-signup/join nem platform token/API key no browser.
  - **17 casos existentes** ganharam as 7 chaves reais em `rotas[]`: `ADV-AUTH-03` (`GET /api/v1/expedicao-bff/session`, `POST /api/v1/expedicao-bff/session/logout`), `ADV-AUTH-07` (`PATCH /api/v1/expedicao-bff/members/:id`), `ADV-AUTH-14` (`session`+`members`), `ADV-AUTH-P01` (`session`), `ADV-API-01`/`ADV-API-17` (`GET .../orders/:id`), `ADV-GATE-01/04/05/06/07` (`POST .../orders/:id/publish`), `ADV-FILE-01/07/09` (`GET .../files/:id`), `ADV-FILE-05/06/11` (`POST .../files`).
  - Contagem: **144 = 129 negativos + 14 positivos + 1 readiness**; `api_v1_int_v1`: 21 negativos + 1 positivo.
- **`mapa-rotas-g2.json`:** 7 rotas BFF novas → **64 chaves**; `GET /api/v1/expedicao-bff/orders/:id` mapeia `ADV-API-01`, `ADV-API-17` e `ADV-API-21` (os três negativos da superfície `api_v1_int_v1`).
- **`rotas-planejadas-g2.json`:** 7 rotas reais do `#1382` acrescentadas; **61 entradas → 64 chaves** de cobertura (marcador v1.6 no arquivo).
- **`fixtures-g2.json` v1.4:** acrescenta o usuário sintético `admin` A e as refs `G2_EXPEDICAO_BFF_SESSION_{A_ADMIN,A_MANAGER,A_VIEWER,A_AGENT,A_LOGOUT,A_REBAIXADA,A_REMOVIDA,A_EXPIRADA,B_MANAGER,SUSPENSA_MANAGER}` (`tipo: sessao_bff`), só por referência no ambiente/cofre. O seed grava apenas SHA-256 do token `exs_` em `expedicao_sso_sessoes`; `A_LOGOUT` é descartável, `A_REBAIXADA`/`A_REMOVIDA`/`A_EXPIRADA` são cenários negativos sem mutar A, `A_AGENT` pode ser rebaixado a viewer por `ADV-AUTH-07` e o seed reinicia antes de cada rodada. Nenhum valor literal de segredo.
- **`validar_suite_g2.mjs` inalterado** (`21507befc9134f5c647b2be421b0a9a316f06c916118a1f803a185b8fa976c77`, lógica v1.6/v1.1, 14 mutações no `--self-test`).
- **Docs:** `MATRIZ-ADVERSARIAL-G2.md`, `MAPA-ROTA-TESTE.md`, `rodadas/README.md` (notas v1.7) e `SHA256SUMS` (15 arquivos: v1.2..v1.7 + demais).
- **Runner no PR `#1380`:** snapshot sincronizado com a v1.7 (144 registros, `PROVENIENCIA.json` 15 arquivos) e adaptadores em `auth_iam.mjs`/`api_v1_int_v1.mjs` para `ADV-AUTH-03`, `ADV-AUTH-07`, `ADV-API-21` e `ADV-AUTH-P01` na rota de sessão do BFF; os testes unitários do runner foram atualizados para 144.

## 3. Hashes (sha256)

| Arquivo | v1.6 (anterior) | v1.7 (atual) |
|---|---|---|
| `casos-g2.json` | `9459dfdc…38ca50ab` | `7a50ef0ab1ab5f50cd41ebfca8c76c7fef0943afcc69cdf21f6c357ee41f888a` |
| `fixtures-g2.json` | `698c93a7…e71ab821` (v1.3) | `0d0d6a11c205914efe77755c0448b6828277d2291b9d1072b823101989d5b71e` (v1.4) |
| `mapa-rotas-g2.json` | `bc3ffc8e…db8adb2c` | `a07c51ed481c9ceaf614e247b96e02f9dfe047683bd439a872c982721479c445` |
| `rotas-planejadas-g2.json` | `e9aa890f…067726ef` | `d110574e8ba77a9f9fc9313c234b76d0b7218c998c10d276c5ff0b0feb45c5f5` |
| `MATRIZ-ADVERSARIAL-G2.md` | `1d91d4ef…90ee4` | `ed30e7f3fde180ac7f794ea7431f5ab60737a59b4e1b63e325e06c3b25d71fa7` |
| `MAPA-ROTA-TESTE.md` | `f78a7ce4…e82361` | `508b219d38aed5efa11fed2dc9ebeea6715a662aa9572451596a227c18a5384c` |
| `rodadas/README.md` | `22429d41…b2110` | `05517e42eb1c7322220661ac80fbc2968a8bb258f3bd7751e5edc29d9d44fcb0` |
| `validacao-local.txt` | `d0c5ff31…473f4f` | `c681ec00d5940619eb1d44f26c4932ca4a658a95f7a40e2b718940bab0d64b6d` |
| `ERRATA-v1.7.md` (novo) | — | ver `SHA256SUMS` |

**Sem mudança desde v1.6:** `validar_suite_g2.mjs` `21507bef…a976c77` · `ERRATA-v1.2.md` … `ERRATA-v1.6.md` (`14837659…e796f18b` na v1.6).

## 4. Validação executada (saída completa em `validacao-local.txt`)

- `node validar_suite_g2.mjs` → **144 registros/144 `PENDENTE`/64 chaves**, `OK estático`, `rc=0`.
- `--rotas/--mapa` reais do **`#1382`** (7 rotas/7 chaves) → `rc=0`; com `ADV-API-21` acrescentado ao mapa real em cópia temporária → `rc=0`; `#1381` (exchange) → `rc=0`; `#1377/#1379` (webhook) → `rc=0`; combinado dos recortes (9 rotas) → `rc=0`.
- `--self-test` → **14 mutações reprovadas**, `rc=0`; `--gate` sem rodada → `rc=1`.
- Rodada sintética temporária fora do repo (heads fictícios; **não é PASS G2**): 144/144 `PASS` → `rc=0`; 1 `NAO_MEDIDO` → `rc=1` (2 erros).
- `SHA256SUMS` da pasta confere os **15 arquivos**.

## 5. O que segue pendente (não medido / riscos)

- **Segurança revalidar o delta v1.7** (`casos-g2.json`, `fixtures-g2.json` v1.4 com refs de sessão BFF, mapa/manifesto e docs); sem PASS/FAIL de gate.
- **`#1382` sob HOLD:** corrigir F-1..F-4 (e F-5) e revalidar no head exato; enquanto o proxy bloquear `/api/v1/expedicao-bff/**` com 401, os adaptadores de staging falham fechado legitimamente.
- **Mapa real do Backend:** `mapa-rotas-p1-bff.json` valida `rc=0`, mas ainda não lista `ADV-API-21` em `GET /api/v1/expedicao-bff/orders/:id`; recomenda-se acrescentar no próximo head para rastreabilidade completa rota→caso.
- **Runner:** `ADV-AUTH-03`, `ADV-AUTH-07`, `ADV-API-21` e `ADV-AUTH-P01` têm sondas HTTP e terminam em `NAO_MEDIDO` até existir fonte de staging para `revogado_em`/papel/auditoria/log/Sentry e cifra do token Fleetbase; `ADV-AUTH-14`, `ADV-GATE-*` e `ADV-FILE-*` ganharam as rotas no catálogo, mas ainda não têm adaptador completo.
- **Staging:** manifesto real completo (BFF/zona/socket/jobs), seed executável/idempotente com as refs `G2_EXPEDICAO_BFF_SESSION_*`, config fail-closed e evidências; sem eles **0 PASS, 0 rodada real** e a rodada `--gate --rodada` exige 144/144 `PASS` no head exato com coassinatura QA + Segurança.
