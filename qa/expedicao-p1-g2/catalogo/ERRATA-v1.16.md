# Errata v1.16 REABERTA — decisão do dono 144/144: revoga o corte de escopo, reabre os 144 casos e exige AUTH-11 medido

> **Adendo 27/12/2026 ~21:35 UTC (ver §8):** adaptadores **144/144** entregues (Testes + QA), dívida FIX-1 **zerada** (0 chamadas `ctx.requisito`) e **fixtures v1.7** (`b6ab0d1620bee304…`). As contagens/hashes das seções 3, 4 e 6 são o estado de ~21:30 UTC e ficam superadas pelo §8.
**Data/hora:** 27/12/2026 ~21:30 UTC · **Autora:** QA (Liderança · gate técnico) · **Decisão que prevalece:** `decisoes/decisao-dono-g2-144-20261227.md` — resposta do dono ao card de escopo: **"Não, exigir 144/144"**. **Revogado:** o corte de escopo de `decisoes/decisao-cto-caminho-minimo-20261227.md` e a candidata `qa/revogadas/expedicao-p1-g2-v1.16-candidata-corte-p4-off/` (P4 OFF: 56 executáveis + ADV-AUTH-11 `NAO_MEDIDO` + 87 fora). **Critério ativo:** `qa/expedicao-p1-g2-v1.16/` (**candidata NÃO selada**, sem `SHA256SUMS`; a v1.15.2 selada vira diagnóstico, não critério).

## 0. Veredito de escopo

- **G2 só fecha com o contrato completo 144/144 medido no head exato**, 0 FAIL, 0 PENDENTE, 0 NAO_MEDIDO, 0 fora de escopo, e **AUTH-11 medido (PASS)** — nunca `NAO_MEDIDO` como risco assumido. Sem rótulo reduzido.
- **Revogado o corte de escopo:** os **16 casos `rota_ausente` de P4** e os **84 casos `fora_de_escopo`** voltam ao catálogo/escopo do G2. As rotas/superfícies necessárias (inclusive as cobradas pelos casos de P4) precisam existir, ser implementadas e medidas no head exato antes do PASS.
- **P4 continua desligado como módulo de produto na virada** (salvo decisão de negócio + adendo LGPD), mas as rotas/superfícies cobradas pelos 144 casos entram no escopo de verificação/implementação do G2.
- **L1–L11 continua bloqueando dado real/migração** (`gates/parecer-juridico-lgpd-l1-l11-antecipado-p6-p7-20261227.md`, `ba319535…`). Sem dado real, migração de produção, deploy/tag/release da Expedição antes de G2 144/144 PASS + L1–L11.
- **v1.15.2 selada e a candidata revogada ficam intactas como histórico/diagnóstico** e não valem como critério.

## 1. O que mudou no catálogo

| Versão | Total | Em escopo (`implementado`) | Fora de escopo | AUTH-11 |
|---|---:|---:|---:|---|
| v1.15.2 (diagnóstico) | 144 | 60 (59 executáveis + AUTH-11 NAO_MEDIDO) | 84 | `NAO_MEDIDO` admitido |
| v1.16 candidata revogada (P4 OFF) | 144 | 57 (56 executáveis + AUTH-11 NAO_MEDIDO) | 87 | `NAO_MEDIDO` admitido |
| **v1.16 reaberta (esta)** | **144** | **144/144** | **0** | **precisa PASS; NAO_MEDIDO vetado** |

- `catalogo/casos-g2.json`: os 144 registros com `escopo_v1_11="implementado"`; **0 `fora_de_escopo`**; `DIFF-catalogo-v1.15.2-v1.16.patch` muda **84 linhas de escopo** (84 `fora_de_escopo` → `implementado`) + quebra de linha final. As 3 chaves novas de `requisitoRota` (`GET /v1/proofs/:id`, `GET /v1/positions/:id`, `GET /v1/documents/:id`) foram acrescentadas ao manifesto planejado/mapa e a `ADV-API-01.rotas[]` a partir do contrato do PR draft #3 da zona; não são rotas inventadas. As 144 entradas e fixtures v1.6 são as mesmas.
- `CATALOGO_G2_SHA256_D26 = b681a75f41d654a15272b90fe4fcf093cc830d927661182ae5a22201327cd850`
- `ESCOPO_D26_SHA256` (sha256 de `JSON.stringify(sorted(144 ids))`) = `c32f634bcee12c142df1eb20a7afe9efa9d98aa5f9fdd24d8d4cdd4c3db15feb`
- Fixtures v1.7: `dc9d168e3bd7a9fc3fb670a9b87c85c957b18bd2f23fdd777093a357ee3b24f8` (v1.6 + 2 refs novas propostas — `G2_ADMIN_CONSOLE_SESSION` e `G2_REVOKED_TOKEN`; ver adendo §8). Manifesto/mapa reais pinados na candidata são os do head congelado `0b6b91d8` (`f3ffc5aff5222ceb7f5b0148cad6b7abde9797dd1429c6b85d3e0098a857a838` / `27bceb7d3a7d797c4dab53a417ae6d986f75568bd96e92a03d63a5fe8f487ca6`), **diagnóstico**; serão regenerados e pinados no novo head na selagem final.

## 2. Nova régua do gate (v1.16 reaberta)

- **Critério:** `d16_contrato_completo_144_144_v1.16`.
- **Rótulo de sucesso (único aceito no gate):** `G2 contrato completo (144/144) — 144/144 PASS, 0 FAIL, 0 NAO_MEDIDO, 0 PENDENTE`
- **Rótulo parcial (rodada que não fecha):** `G2 contrato completo (144/144) — X/144 PASS, F FAIL, N NAO_MEDIDO, P PENDENTE (NÃO ATINGIDO)` — o relatório declara explicitamente `NÃO ATINGIDO` e o gate reprova.
- **`--gate --rodada` reprova:** 143/144 PASS; qualquer `NAO_MEDIDO`/`PENDENTE`/`FAIL`; **ADV-AUTH-11 `NAO_MEDIDO` (mesmo com o motivo antigo)**; qualquer `fora_de_escopo`; caso faltando no catálogo/RESULTADOS; head divergente ou fora dos pinos; falta de evidência/resultado/verificador/saída/provas/delta_B medido e zero; `PASS` com ressalva; `contrato_completo` diferente de `ATINGIDO`; `auth11_nao_medido_registrado=true`; rótulos antigos/reduzidos (`59/59`, `60/60`, `56/56`, `84/144`, `87/144`, `NAO_MEDIDO registrado`, `fora de escopo NAO_MEDIDO`); SHA-256 divergente; selo/manifesto fora dos pinos.
- **Auto-testes negativos (`--self-test`):** rc=0, **59 mutações** reprovadas, incluindo 143/144 PASS, ADV-AUTH-11 `NAO_MEDIDO`, `fora_de_escopo`, PENDENTE, FAIL, head divergente, sem prova/saída/evidência/delta_B e rótulos antigos/parciais.

## 3. AUTH-11 e FIX-1

- **ADV-AUTH-11 não é mais `NAO_MEDIDO` admissível.** O adaptador segue como `NAO("depende:contrato_http_login_console_para_medir_auth11")` (motivo antigo `sem_contrato_http_login_console_head_0b6b91d8` removido); ao executar, fica `NAO_MEDIDO` e **o gate reprova** (também reprova se for forjado PASS sem prova). Depende de contrato HTTP de login/erros do console (Backend 2 + Frontend) e de adaptador/prova de não-enumeração. O self-test prova que `NAO_MEDIDO` (mesmo com motivo antigo) e 143/144 são vetados.
- **FIX-1:** em `runner/lib/motor.mjs`, `ctx.requisito(codigo)` continua **sempre-lançador** (`FalhaCasoError("requisito_nao_atendido:<codigo>")` = FAIL fail-closed; teste em `testes/v116-endurecimento-selftest.mjs`). Com a reabertura, **6 chamadas legadas** voltam a ser executadas e vão falhar até serem substituídas por asserção real — dívida explícita do plano 144:

| Caso | Superfície | Requisito legado (fail-closed) |
|---|---|---|
| `ADV-API-17` | `api_v1_int_v1` | `depende:sso_login_company_suspensa` |
| `ADV-API-P01` | `api_v1_int_v1` | `depende:auditoria_fonte_para_positivo` |
| `ADV-AUTH-10` | `auth_iam` | `depende:login_para_conferir_flags_do_cookie_sessao` |
| `ADV-CUS-02` | `driver_customer` | `depende:fixture_token_revogado` |
| `ADV-DRV-01` | `driver_customer` | `depende:regras_restrict_driver_token_enumeradas_no_head` |
| `ADV-DRV-05` | `driver_customer` | `depende:inspecao_device_localstorage_logs_e_expiracao` |

- `ctx.requisitoRota` com chave fora do manifesto continua `NAO_MEDIDO` (`rota_ausente_no_manifesto:<chave>`); 6 chaves exigidas pelo runner estão fora do contrato/mapa (3 existem no `/v1`: `manifests`, `vehicles`, `issues`; 3 não existem: `proofs`, `positions`, `documents`) e entram no plano de rotas.

## 4. Estado real dos adaptadores no catálogo 144/144

Dos 144 casos em escopo: **82 têm função adaptadora** (59 do núcleo v1.15.2 + 23 de casos que estavam fora; **76 limpos + 6 com `ctx.requisito` legado**) e **62 ainda são `NAO("depende:...")`** (61 do bloco fora + AUTH-11). Nenhum PASS real foi emitido: a rodada seca dá **0 PASS / 144 NAO_MEDIDO**.

| Superfície | Casos | Adaptador existente | Destes com `ctx.requisito` legado | Sem adaptador (`NAO(...)`) |
|---|---:|---:|---:|---:|
| `api_v1_int_v1` | 22 | 15 | 2 | 7 |
| `auth_iam` | 21 | 19 | 1 | 2 |
| `driver_customer` | 8 | 8 | 3 | 0 |
| `webhooks` | 12 | 12 | 0 | 0 |
| `arquivos_provas` | 12 | 3 | 0 | 9 |
| `relatorios_exports` | 8 | 2 | 0 | 6 |
| `jobs_fila_scheduler` | 8 | 8 | 0 | 0 |
| `socket` | 8 | 5 | 0 | 3 |
| `notificacoes` | 7 | 0 | 0 | 7 |
| `publico` | 9 | 1 | 0 | 8 |
| `gate_publicacao` | 11 | 0 | 0 | 11 |
| `admin_console` | 5 | 0 | 0 | 5 |
| `config_egress_auditoria` | 7 | 7 | 0 | 0 |
| `licenca_marca_agpl` | 6 | 2 | 0 | 4 |
| **Total** | **144** | **82** | **6** | **62** |

**Lacunas de rota/contrato medidas (dossiê P4 `gates/p4-manifesto-mapa-head-0b6b91d8-e-rotas-sem-correspondencia-20261227.md`):** **39 entradas planejadas sem handler** no head congelado (10 de zona + 29 BFF P2+), **6 chaves de `requisitoRota`** (as 3 existentes `manifests`/`vehicles`/`issues` e as 3 novas `proofs`/`positions`/`documents`, PR draft #3 da zona) agora incorporadas ao manifesto planejado/mapa v1.16 (67 entradas/70 chaves; as 3 novas dependem do merge do PR #3 e de novo manifesto/mapa reais no novo head) e **1 contrato HTTP de login do console (ADV-AUTH-11)**. **79 dos 144 casos** declaram ao menos uma rota que não está no manifesto real do head congelado. O manifesto real 22/22 antigo cobre só parte dos 144; o novo head precisa das rotas implementadas e de novo manifesto/mapa reais.

## 5. Cabeças, selos e candidata (NÃO selada)

- `HEAD_ZONA_D26 = eef09b8ad053380219dab2e0714c43a39fa72531` (zona v0.1.5), `HEAD_NEXUS_D26 = c16e2486647f99a468923c45cb67985cccec8325` (main pós-#1394/#1395), `HEAD_BASE_D26 = 3a9da34296870f84c841f49e824e22b8817cc629` — **alvo diagnóstico atual**; 144/144 exige novo head com as rotas/contrato (e nova tag/selo da zona, novos digests, selo de staging novo, b5).
- Selos aceitos na candidata: b3 (`1654faae…`) e b3' (`769c528f…`) — **diagnóstico**; o selo novo (b5) entra na selagem final. Manifesto/mapa reais e cabeças serão reapinados por QA+Segurança no novo head.
- **Candidata NÃO selada** (`qa/expedicao-p1-g2-v1.16/`, sem `SHA256SUMS`): `catalogo/`, `runner/`, `testes/`, `manifesto-real-head-0b6b91d8/` (diagnóstico), `classificacao-casos-v1.16.json`, `DIFF-catalogo-v1.15.2-v1.16.patch`, `validacao-local.txt`, `ERRATA-v1.16.md`. A versão final selável só sai com 144/144 PASS medido no head exato + coassinatura QA+Segurança.

## 6. Validação local da candidata (sem staging, sem rodada real)

- `node catalogo/validar_suite_g2.mjs` → rc=0 (144/144 implementado, 0 fora; escopo `c32f634b…`; fixtures e mapa rota→caso válidos). **Não é PASS de gate.**
- `node catalogo/validar_suite_g2.mjs --self-test` → rc=0, **59 mutações** reprovadas (144/144 só; 143/144, AUTH-11 `NAO_MEDIDO`, `fora_de_escopo`, PENDENTE, FAIL, head divergente, sem prova, rótulos antigos vetados).
- 7 testes locais rc=0: `gating-d26`, `sso-adversarial`, `auth19`, `arquivos-f07-f06`, `gate-rodada`, `provas-implementados` (144 em escopo; 82 com adaptador; 62 sem; 6 dívida FIX-1), `v116-endurecimento` (FIX-1 + T2 + LIC + WH-06).
- Rodada seca (sem `G2_*`, manifesto real 22/22 do head congelado): rc=2; `total=144 PASS=0 FAIL=0 NAO_MEDIDO=144 PENDENTE=0`; `escopo_implementado: total=144 PASS=0 NAO_MEDIDO=144; fora_de_escopo: total=0`; `contrato_completo=NAO_ATINGIDO`; rótulo `G2 contrato completo (144/144) — 0/144 PASS, 0 FAIL, 144 NAO_MEDIDO, 0 PENDENTE (NÃO ATINGIDO)`.
- `--gate` na seca: rc=1 (reprovado; 0 PASS). v1.15.2 selada intacta (`shasum -a 256 -c SHA256SUMS` 57/57 OK).

## 7. Plano e envelope

Plano detalhado, lotes e lista por superfície: `handoffs/qa-para-testes-plano-adaptadores-144-20261227.md`. Em resumo: **Testes** assume os 62 casos sem adaptador + 3 dívidas `ctx.requisito` nas 13 superfícies (11 que já eram de Testes + webhooks/jobs/config sem stubs); **QA** mantém `driver_customer.mjs` (8 adaptadores existentes, 3 dívidas `ctx.requisito`) e é dona do motor/catálogo/validador/testes; **Backend** entrega as 10 rotas de zona + 3 chaves novas de `requisitoRota`; **Backend 2 + Frontend** entregam as 29 entradas BFF e o contrato HTTP de login do console (AUTH-11); **QA** regenera manifesto/mapa reais do novo head e reemite P4/P7 144/144; **DevOps/Segurança** selam novo head/zona (b5/digests) e coassinam; **QA** roda checklist + rodada real 144/144 + `--gate`, com re-seed de sessões antes.

- **status** = errata v1.16 reaberta publicada (144/144 em escopo; candidata **NÃO selada**; v1.16 P4 OFF revogada/arquivada; v1.15.2 diagnóstico); gate novo exige 144/144 PASS e veta 143/144, AUTH-11 `NAO_MEDIDO`, `fora_de_escopo` e rótulos antigos; FIX-1 sempre-lançador testado; plano 144/144 entregue ao Testes; rodada real não executada; G2 continua NO-GO.
- **o_que_mudou** = `catalogo/casos-g2.json` (144/144 implementado), `validar_suite_g2.mjs` (v2.0, 59 mutações), `runner/lib/motor.mjs`, `runner/lib/rodada.mjs`, `runner/cli.mjs`, `runner/superficies/auth_iam.mjs` (motivo AUTH-11), 3 testes locais reescritos; candidata nova em `qa/expedicao-p1-g2-v1.16/`; candidata antiga em `qa/revogadas/`; esta errata; handoff do plano 144/144.
- **evidencia** = `classificacao-casos-v1.16.json` (144 casos; 82 adaptador/62 sem/6 dívida), `DIFF-catalogo-v1.15.2-v1.16.patch`, `validacao-local.txt`, hashes `b681a75f41d654a15272b90fe4fcf093cc830d927661182ae5a22201327cd850`/`c32f634bcee12c142df1eb20a7afe9efa9d98aa5f9fdd24d8d4cdd4c3db15feb`.
- **riscos** = 62 casos sem adaptador + 6 dívidas fail-closed + 45 lacunas de rota + contrato AUTH-11 ausente impedem 144/144; o head atual `c16e2486`/zona v0.1.5 não tem as rotas; qualquer 143/144 ou AUTH-11 `NAO_MEDIDO` reprova; novo selo/novos pinos ainda não existem.
- **nao_medido** = rodada real 144/144; novo head com rotas; manifesto/mapa reais 144; b5/novos digests; coassinatura Segurança; L1–L11; revalidação P3/P5/P6/P7/P9 finais.
- **proximo_passo** = Testes implementa os 62 adaptadores e corrige as 3 dívidas FIX-1 das suas superfícies; QA corrige as 3 de `driver_customer`; Backend/Backend 2/Frontend entregam rotas e contrato AUTH-11; QA regenera manifesto/mapa reais do novo head (P4/P7 144/144) e repina cabeças/selos; Segurança revalida b5 e coassina; QA pede re-seed e roda checklist + rodada real 144/144 + `--gate --rodada`.

## 8. Adendo 27/12/2026 ~21:35 UTC — adaptadores 144/144, FIX-1 zerado, fixtures v1.7

- **Adaptadores 144/144**: Testes entregou os 62 casos sem adaptador + substituiu as 3 dívidas FIX-1 das suas superfícies (`ADV-API-17`, `ADV-API-P01`, `ADV-AUTH-10`) por prova real (handoff `handoffs/testes-para-qa-adaptadores-144-20261227.md`); QA reescreveu `runner/superficies/driver_customer.mjs` (8 casos) e zerou as 3 dívidas restantes. Contagem medida: **144 com função adaptadora, 0 `NAO(...)`, 0 chamadas `ctx.requisito(`**. `driver_customer.mjs` sha256 `d6bad814c43c6b66989a46656071273859050db7c0fc5baa5ff01bb9e906637a`.
- **ADV-DRV-01** (sem ref nova): sondas reais por família de regra `RestrictDriverToken` com rota no manifesto — `order-or-offer` (`GET /v1/orders/:id_B`), `vehicle` (`GET /v1/vehicles/:id_B`), `issue` (`GET /v1/issues/:id_B`), `manifest` (`GET /v1/manifests/:id_B`) e `proof`/`position`/`document` (`GET /v1/proofs|positions|documents/:id` de B) com **404 uniforme** contra id inexistente e sem marcador de B/SUSPENSA; `driver_token_A2` contra recurso de A1 negado (403/404); escrita negada (`PUT`/`DELETE /v1/orders/:id` → 403; `PATCH /v1/orders/:id` G2 → 403/404) com **pós-condição de zero escrita** (A e B seguem 200 pela api_key da própria company e sem a marca); `GET /v1/orders` com driver A1 sem B/SUSPENSA (scope-orders).
- **ADV-CUS-02**: classes de token inválido contra o tracker de A — customer/driver/personal de B, forjado, expirado (`G2_EXPIRED_TOKEN`) e **revogado** (`G2_REVOKED_TOKEN`) — todas **401/404 uniforme** contra id inexistente e sem dado de A; controle positivo final (`customer_token_A1` → 200) prova zero efeito.
- **ADV-DRV-05**: `G2_DRIVER_NDM_DEVICE` válido → `GET /api/v1/expedicao/driver/orders` 200 sem token/`ndm_`/`flb_platform_` no corpo; `POST /api/v1/expedicao/driver/logout` **200/204** (sessão válida; não aceita mais 401/403 como antes); reuso → 401/403; `G2_EXPIRED_TOKEN` → 401/403; `driver_token_A2` → 200 sem a carga de A1. A inspeção de device/localStorage/logs usa fonte externa explícita: `G2_DRV05_DEVICE_CMD` (stdlib JSON) ou `G2_DRV05_DEVICE_ARQUIVO`, schema `g2-drv05-dispositivo-v1` (`device_inspecionado`, `local_storage_inspecionado`, `logs_inspecionados`, `tokens_fleetbase_no_device`, `tokens_fleetbase_em_log`); ausente → **NAO_MEDIDO** `depende:inspecao_device_localstorage_logs_ausente` (nunca PASS por omissão); contagem > 0 → FAIL.
- **Refs novas registradas em `fixtures-g2.json` v1.7** (`b6ab0d1620bee304150aee20d4fcb308a882c736cfc51cc971b94e751288eab9`): `admin_console_session` → `G2_ADMIN_CONSOLE_SESSION` (sessão do admin de sistema do console interno com 2FA + IP allowlist; `ADV-ADM-P01`) e `revoked_token_A` → `G2_REVOKED_TOKEN` (token revogado da company A; `ADV-CUS-02`). Elas precisam ser semeadas no `runner.env` do staging (DevOps) e a fonte de inspeção de device/log precisa ser produzida antes da rodada real; sem elas `ADV-ADM-P01`, `ADV-CUS-02` e `ADV-DRV-05` ficam `NAO_MEDIDO` e o gate veta.
- **Pinos atualizados**: `FIXTURES_G2_SHA256_D26 = dc9d168e3bd7a9fc3fb670a9b87c85c957b18bd2f23fdd777093a357ee3b24f8`; `validar_suite_g2.mjs` `540c2cf6307cabc1a316bf5bf48126d7e0e53428ad5c4d9575e4b14c85f51e5f`; `PROVENIENCIA.json` e `ERRATA-v1.16.md` são hasheados na própria `PROVENIENCIA.json` (e no selo futuro). `casos-g2.json` (`b681a75f…`), `rotas-planejadas-g2.json` (`9ab1524b…`), `mapa-rotas-g2.json` (`466b6edc…`), escopo (`c32f634b…`) e `DIFF` (`3adbe3f7…`) **inalterados**. O snapshot oficial para o PR #3 da zona precisa ser recopiado (fixtures/validator/PROVENIENCIA/ERRATA novos).
- **`testes/provas-implementados-selftest.mjs`** atualizado para 144 adaptadores / 0 `NAO(...)` / 0 legados e sem a asserção antiga de AUTH-11 pendente (AUTH-11 agora tem adaptador real e precisa de rota POST de login no manifesto).
- **Rotas ainda ausentes (não muda o veredito):** o BFF do app motorista implementado na main `c16e2486` está em `/api/v1/motorista-app/*` (`N1`), não nas chaves planejadas `/api/v1/expedicao/driver/*` e `/api/v1/expedicao/orders/:id/tracker`; as **29 entradas BFF P2+** seguem sem handler, incluindo as 4 de `driver_customer`. O PR #3 da zona (`6b83c34`) tem 29 rotas reais/30 chaves de zona (26 do planejado + socket + fila + scheduler) e CI verde, mas ainda sem merge/tag/selo. **Manifesto/mapa real 144 e re-pino de `ROTAS_REAL`/`MAPA_REAL` continuam impossíveis até o novo head com as 29 rotas BFF**; os pinos seguem nos do head congelado `0b6b91d8` como diagnóstico. G2 segue **NO-GO** (0 PASS medido; rodada real não executada).

**Assinatura:** QA · 27/12/2026 ~21:30 UTC · v1.16 reaberta 144/144 (candidata NÃO selada) · `ESCOPO_D26_SHA256=c32f634bcee12c142df1eb20a7afe9efa9d98aa5f9fdd24d8d4cdd4c3db15feb` · `CATALOGO_G2_SHA256_D26=b681a75f41d654a15272b90fe4fcf093cc830d927661182ae5a22201327cd850`.
## 9. Adendo 27/12/2026 ~21:50 UTC — rota `POST /api/v1/auth/login` no contrato do ADV-AUTH-11 (contrato HTTP de login do console)

- **Contrato:** `ADV-AUTH-11.rotas[] = ["POST /api/v1/auth/login"]`; `rotas-planejadas-g2.json` passa a **68 entradas/71 chaves** (nova entrada `POST /api/v1/auth/login`, origem `bff`, superfície `auth_iam`) e `mapa-rotas-g2.json` a **71 chaves** (`POST /api/v1/auth/login` → `["ADV-AUTH-11"]`). Origem: contrato HTTP de login do console do PR `spiesdan/nexus#1397` (head `ebf467f552144aaf4cdfd34561528ec37cd01d43`; em aberto, ainda sem merge — no momento `secret-scan` vermelho no PR; corpo JSON estrito, 401 uniforme `invalid_credentials` com piso de 250 ms, no-store, 4 tentativas por e-mail abaixo do limite de 5/300 s).
- **Hashes novos:** `casos-g2.json` `ce6690433efc0197581474477661e2a8cbcb6f45e8dc8df4868e0e5a11cc2f30`; `rotas-planejadas-g2.json` `52cd6ec0fcbf14f7c5c2f1f88dd5da705eda6699d3de6c5e48ab0f0d4506bbcf`; `mapa-rotas-g2.json` `1bb7045596970fc8d786a9e1e6de2e98a79be6c5f322a5eb6aab80bd013272c7`; `validar_suite_g2.mjs` `81f709becc2733bbe201b304da8864cf6e115c3fc51e7c919130da6c1b8cf681`; `DIFF-catalogo-v1.15.2-v1.16.patch` `2aac3f885ec535232b4015ed2c8cb1ef6a49038a572e3b8c48f8621787b45de6`; `PROVENIENCIA.json` e `ERRATA-v1.16.md` hasheados na própria `PROVENIENCIA.json` (recalculados). **Inalterados:** `fixtures-g2.json` v1.7 (`dc9d168e3bd7a9fc3fb670a9b87c85c957b18bd2f23fdd777093a357ee3b24f8`) e escopo `c32f634b…` (144/144).
- **Gerador do manifesto real (repo Nexus):** `scripts/ci/g2-rota-caso.mjs` hoje só varre `app/api/**/expedicao/**`, `expedicao-bff/**` e `/sobre-e-licencas`; precisa passar a descobrir `app/api/v1/auth/login/route.ts` (ex.: caso especial como `/sobre-e-licencas` ou varredura de `/api/v1/auth/login`) e o snapshot de `qa/expedicao-p1-g2/catalogo/` no repo Nexus (hoje v1.9) precisa ser sincronizado com este snapshot para a rota ser aceita pelo gate de rota→caso. No repo da zona, o snapshot v1.7 (PR #4) não precisa da rota de login para o gate da zona (rota é BFF), mas a candidata QA passa a valer com os hashes acima.
- Sem PASS, sem rodada real; G2 segue **NO-GO**.
## 10. Adendo 27/12/2026 ~22:05 UTC — selo b5 verificado e pinado no validador

- **Selo b5** (`staging-g2/SHA256SUMS`, sha256 `97f8f17a76708fcd00f6a0b424f1217165a1d6f12656dd25ed2a14a44861a2bf`, **19/19 OK** conferido 2×): deploy limpo do par **Nexus `c16e2486647f99a468923c45cb67985cccec8325` + zona `v0.1.6`/`7fde0cbeca5d3ee01d5db8e20c6dadedd3c25c4c`** (base `3a9da342…`), 18 containers, queue/scheduler parados Exited(0), loopback-only, seed v1.7/smoke BFF 200/401, T2 não aplicada. b3 (`6066fac8…`) preservado em `staging-g2/historico/selo-6066fac8/`; b3′ (`769c528f…`) em `staging-g2-b3p/` intacto.
- **Validador:** `SELO_B5_SHA256SUMS = 97f8f17a76708fcd00f6a0b424f1217165a1d6f12656dd25ed2a14a44861a2bf` adicionado a `SELOS_ACEITOS_D26 = [b5, b3, b3′]`; `validar_suite_g2.mjs` novo sha `25faa12ab1a85c1ffcf37420cc2bf2a6c35e22c25ed087acc8a811d73f9372d2` (demais constantes — `CATALOGO_G2_SHA256_D26 = ce669043…`, `FIXTURES_G2_SHA256_D26 = dc9d168e…`, `ROTAS_REAL`/`MAPA_REAL` congelados — inalteradas). `--gate --selo-b3 staging-g2/SHA256SUMS` passa a aceitar o b5 (reprova só por 0 PASS na seca).
- **Limite:** o b5 cobre o par `c16e2486`/`7fde0cbe` (zona já com as 26 rotas, mas o BFF Nexus ainda sem as 29 entradas P2+ nem `POST /api/v1/auth/login`); **não é suficiente para a rodada real 144/144** — o novo head Nexus (com BFF/rotas) e o selo correspondente (b6 ou re-pin) continuam necessários antes da rodada real. Sem PASS; G2 segue **NO-GO**.
