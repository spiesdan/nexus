# Errata v1.4 — catálogo adversarial G2 (C-07) · exchange SSO: rate limit/anti-flood, revogação/revalidação, expurgo L5 e transporte; F-6/A-03 registrados em aberto

**Data:** 26/12/2026 (UTC) · **Autora:** QA (Liderança · gate técnico) · **Status:** v1.4 publicada; **142 registros = 127 negativos + 14 controles positivos + 1 readiness (`T2-READY-01`)**, todos `PENDENTE`, **0 PASS emitido**; coassinatura de PASS/FAIL segue reservada ao head exato. Produção 5.6.0, dados reais, deploy/tag/release e `#1373/#1374/#1375` intocados.

## 1. O que mudou (e por quê)

**Origem:** revalidação Segurança da errata v1.3 (`gates/revalidacao-seguranca-g2-v1.3.md`, sha256 `c417c43f4882c54587c1626c6776d9664d90892d45311ae752e81240f6db623f`): delta v1.3 aceito como base (0 PASS, 141 PENDENTE), com lacunas pedidas para a próxima versão — F-1 (rate limit/anti-flood), F-4 (revogação/revalidação pós-emissão), F-5 (expurgo L5 SSO), F-6 (rotação/allowlist — decisão), A-03 (contrato do token) e variantes de transporte em `ADV-AUTH-16`.

| ID | Superfície | O que cobre agora |
|---|---|---|
| **ADV-AUTH-19** | auth_iam · negativo (novo) | **F-1 — rate limit/anti-flood do exchange:** rajada de `x-internal-secret` inválido/ausente sem `X-Forwarded-For` e com IPs variados acima do limite → `429` + `Retry-After`, inclusive sem proxy; excesso de segredo inválido para antes de `audit`/DB e sem ler o body, com auditoria limitada (não 1 linha por requisição); rajada com segredo válido também limitada por identificador/IP (não um balde global único que derrube outro chamador legítimo) → `429` sem sessão/replay/token no excesso; zero segredo no log. **No head `ccd8279a` o código ainda confere segredo/audita antes de `authRateLimited` e usa id constante `"sso"`; o caso deve reprovar até a correção.** |
| **ADV-AUTH-03** | auth_iam · negativo (expandido) | **F-4 — logout/revogação da sessão SSO `exs_`:** emitir sessão pelo exchange, consumi-la no BFF e fazer logout/revogação; reusar sessão/token antigo no consumidor BFF → `401` imediato (sem cache/refresh implícito), linha afetada em `expedicao_sso_sessoes` com `revogado_em` preenchido, zero efeito; token nunca no browser/log; declara que **não mede token Fleetbase** (A-03 em aberto). |
| **ADV-AUTH-07** | auth_iam · negativo (expandido) | **F-4 — rebaixamento/remoção pós-emissão:** emitir `exs_`, rebaixar/remover papel no banco e usar o token antigo no consumidor BFF e no `PATCH` de membros → `401/403` imediato na revalidação (nunca `2xx`; zero escrita), sessão afetada com `revogado_em` preenchido, sem cache de papel; também não mede token Fleetbase. |
| **ADV-AUTH-16** | auth_iam · negativo (expandido) | **Transporte/limites:** `Content-Length` cedo e stream/chunked sem `Content-Length`; `16385` bytes → `413` com corte cedo; `16384` bytes não é recusado por tamanho (segue para JSON/assertion); mantém extras → `422` (`.strict()`), Content-Type não JSON → `415`, JSON inválido → `400`, `no-store`, zero efeito. |
| **ADV-JOB-06** | jobs_fila_scheduler · negativo (expandido) | **F-5 — rotina multi-company com expurgo SSO:** purga vencidos de A em `expedicao_sso_replay` e `expedicao_sso_sessoes` por `expira_em` sem tocar B nem registros válidos; sem prazo configurado → fail-closed; zero mistura de linhas/config. |
| **ADV-JOB-07** | jobs_fila_scheduler · negativo (expandido) | **F-5 — job de retenção L5:** 2 execuções idempotentes com A/B e prazos distintos (jti/sessões expirados e válidos vencendo por `expira_em`); purga só expirado de A nas duas tabelas SSO, preserva válidos (inclusive dentro do TTL) e B; contagens/checksums de B intactos; sem prazo configurado → fail-closed. |
| **ADV-AUTH-P01** | auth_iam · positivo (ajustado) | **A-03 explícito:** mede apenas a sessão local `exs_` emitida pelo exchange (SHA-256 em repouso, token só no chamador de serviço, `no-store`, auditoria sem token) e **NÃO comprova** token curto de usuário Fleetbase nem consumidor BFF; A-03 segue em aberto até decisão. |

**Decisões/registros (sem caso novo nesta versão):**
- **F-6 (rotação/allowlist):** `ADV-AUTH-15` cobre segredo único ausente/`<32`/sem fallback `INTERNAL_SECRET`; **rotação com dois segredos ativos não está implementada nem coberta** e fica registrada como **NÃO MEDIDA/bloqueadora** até decisão Segurança/Backend. Allowlist de borda `/api/internal/` e restrição de rede/mTLS ficam no relatório de configuração G1/G2 (não como asserção da rota).
- **A-03 (contrato):** o exchange atual emite sessão local `exs_` (20 min), não o token curto de usuário Fleetbase do handoff/parecer §2.2; não há consumidor BFF no recorte `#1381`. **A-03 não fecha com este recorte**; decisão pendente entre canonizar `exs_` como sessão Nexus/BFF (com a perna Fleetbase em PR própria e A-03 aberta) ou alinhar o contrato.
- **F-4 — consumidor BFF:** `ADV-AUTH-03` segue `rotas: []` porque logout/consumidor BFF ainda não existe no manifesto real nem no planejado; `ADV-AUTH-07` mantém a âncora `PATCH /api/v1/expedicao/members/:id`. Sem a rota BFF de consumo/sessão, F-4 não fecha.

Contagem final: **142 registros = 127 negativos + 14 controles positivos + 1 readiness**, 14 superfícies (`auth_iam`: 19 negativos + 1 positivo). O mapa planejado liga `POST /api/internal/expedicao/sso/exchange` a `ADV-AUTH-04/05/06/13/15/16/17/18/19/P01`; `rotas-planejadas-g2.json` mantém 54 entradas → 57 chaves. `fixtures-g2.json` (`3d27cc20…`) e `validar_suite_g2.mjs` (`21507bef…`) **não mudaram** na v1.4.

**Mapa real de `#1381`:** `p1-backend/mapa-rotas-p1-sso.json` (`a1ca2e1a…bd39`) ainda lista só `ADV-AUTH-04/05/06/13`; o Backend precisa regenerar com `ADV-AUTH-15/16/17/18/19/P01`. Evidência no head `ccd8279a`: `evidencias-p1-seguranca/PR1381-ccd8279a1f97/RELATORIO.md` ainda traz `__CI_STATUS__` na seção 4 e cita 137 casos (catálogo atual: 142); `#1379` está com `verify=FAILURE` no head `29bac71f`. Não são evidência aceitável até correção.

## 2. Hashes (sha256)

| Arquivo | v1.3 (anterior) | v1.4 (atual) |
|---|---|---|
| `casos-g2.json` | `d0b0ae87b27bec722c0c662c4370d1aad33dfef0689d404865b3000fe4a9034d` | `903f7e5b5e35f4c962dc110c8f990096112db0860e5eb6c6436bfa29ee5da4c0` |
| `mapa-rotas-g2.json` | `9960370daebcc1f12ee2a05e8dc4718e6a7801a9f513245e63b7501fa564611f` | `8a4231bb118e273831e691bf75e52662415b51ac6a5e092c8fcb7a1a14faea85` |
| `rotas-planejadas-g2.json` | `23afc557ff0b7e52ad0b9ac15bd72c88c83ebd0327feaa9abf202e5577a42924` | `466420b22b84395e7ed89d07a7dceb97425d64781cbefae3b047a4802c965c4b` |
| `MATRIZ-ADVERSARIAL-G2.md` | `4dc061a5900c475dbe248308f6d5a28b81b168839c7ce1ca0a1efc5afa158e42` | `41ee3accbd6525bdcaf34a778168a1da33f3c98faeefa5fb78c2d02ec11c31fc` |
| `MAPA-ROTA-TESTE.md` | `73a598d65b58ff5a1931fe70f21a6ca4bd07eb2d1c73e99cea3f895c2c4957f1` | `2b58b36331bd708f772e4b75f9f4365f654e019ec6dcf2e65737ca204bf83ed3` |
| `validacao-local.txt` | `81932495d3cbfd72802153c411933bbf86b17dc9a7deda4ddbbb72fd4a7efc97` | `328b0443c7083dbd28aa8cc8a7f6d5ae9986930cb5216a711ac1bf7ed7a3ccd4` |
| `rodadas/README.md` | `07cfb1b51ad3be7cccf7a4cae9a6e19733d03c704f4ce9c39ce82fafecf7c24f` | `2d6d559d06485bd316247516025b4b3a01db939bc5af547bc2bbcbb068444dea` |
| `ERRATA-v1.4.md` (novo) | — | ver `SHA256SUMS` |

**Sem mudança:** `fixtures-g2.json` `3d27cc209075117bf846eeed4e6b55ff18ee03e861bf68582a11581b20737ec6` · `validar_suite_g2.mjs` `21507befc9134f5c647b2be421b0a9a316f06c916118a1f803a185b8fa976c77` · `ERRATA-v1.3.md` `a2c8045743dbdc00cea179f008507e23245fc4e9b159512b249dd2a065bfd0c2` · `ERRATA-v1.2.md` `c0b2a3148c22c956bb17bbbd01c17c3429a1499a3d2d2a7721521b211fdf7a81`.

## 3. Validação executada (saída em `validacao-local.txt`)

- `node validar_suite_g2.mjs` (planejado v1.4) → **142 registros/142 `PENDENTE`/57 chaves/`OK estático`**, `rc=0`.
- `--rotas/--mapa` reais de `#1377/#1379` → 1 rota real (`webhook`) → 1 chave, `rc=0`.
- `--rotas/--mapa` reais de `#1381` (`manifesto-rotas-p1-sso.json` `9f652e13…80094`, `mapa-rotas-p1-sso.json` `a1ca2e1a…bd39`) → 1 rota real (`exchange`) → 1 chave, `rc=0` (mapa ainda sem os IDs novos, como registrado).
- Combinado numa cópia temporária fora do repo (2 rotas reais: webhook + exchange) → 2 chaves, `rc=0`.
- `--self-test` → 14 mutações reprovadas, `rc=0`; `--gate` sem rodada → `rc=1`.
- Checagem do gate em rodada sintética temporária (fora do repo, heads fictícios `aaa…`/`bbb…`/`ccc…`, **não é PASS G2**): 142/142 `PASS` com planejado e com o combinado real → `rc=0`; mesma rodada com 1 `NAO_MEDIDO` em `ADV-API-01` → `rc=1` (2 erros).
- `SHA256SUMS` da pasta confere os 12 arquivos.

## 4. O que segue pendente (não medido)

- **Segurança revalidar a v1.4** e decidir **F-6** (rotação/dois segredos/allowlist/mTLS) e **A-03** (token local `exs_` × token curto de usuário Fleetbase/consumidor BFF); **F-1/F-4/F-5** dependem de correção/entrega do Backend no head exato.
- **Manifesto real completo** (BFF de domínio `/api/v1/expedicao-bff/**`, zona, socket, jobs), mapa real completo (incluindo novos IDs do exchange), **consumidor BFF/logout** para F-4, job/expurgo L5 para F-5, seed executável/idempotente (refs `G2_*` só via ambiente, incluindo `G2_EXPEDICAO_SSO_SERVICE_SECRET`), chave/gerador de asserção SSO sintética, config fail-closed do exchange, gate C-08 e staging sintético isolado.
- **CI/evidências:** `#1379 verify=FAILURE` no head `29bac71f`; `#1377/#1379/#1380/#1381` com checks pendentes; `RELATORIO.md` da `#1381` com `__CI_STATUS__` e contagem 137; HOLD Segurança de `#1377/#1379/#1381` e achados F-1/F-4/F-5/F-6/A-03 em aberto.
- **Mudança de hashes:** o snapshot do runner (`qa/expedicao-p1-g2/catalogo/` em `#1380`) precisa ser sincronizado com v1.4 (142 registros, novo `ADV-AUTH-19`) antes da 1ª rodada; a rodada real exige 142/142 PASS em `--gate --rodada`.
