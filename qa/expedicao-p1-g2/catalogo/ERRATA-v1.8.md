# Errata v1.8 — seed de `A_REMOVIDA` (fixtures v1.5) e reciprocidade caso→mapa (validador v1.2)

**Data:** 26/12/2026 (UTC) · **Autora:** QA (Liderança · gate técnico) · **Status:** delta v1.8 publicado; **144 registros = 129 negativos + 14 controles positivos + 1 readiness (`T2-READY-01`)**, todos `PENDENTE`, **0 PASS emitido**, **0 rodada real**. Produção 5.6.0, dados reais, deploy/tag e `#1373/#1374/#1375` intocados. Delta v1.8 aguarda revalidação da Segurança; HOLD do `#1382` segue mantido (achados de código F-1..F-5).

## 1. Origem

- Revalidação de Segurança do delta v1.7: [`gates/revalidacao-seguranca-g2-v1.7.md`](../../gates/revalidacao-seguranca-g2-v1.7.md) (`3e2e882e93d7d86716fd4ab7210cbd3f8a08cc6404b6d23e7799af2723334c2c`) — **delta v1.7 aceito para catálogo/fixtures/mapa**; **HOLD do `#1382` mantido** no head `cf50641beebc453d1a5501b8643ca3afee935b2b`; **sem PASS/FAIL de gate** (0 PASS, 144 PENDENTE, 0 rodada real).
- Duas observações da Segurança para staging/rastreabilidade: (a) `sessao_bff_A_REMOVIDA` reutilizava o usuário `a2` de `A_VIEWER`, mas `user_organizations` tem `UNIQUE (user_id, organization_id)` e o cenário exige membership com `revoked_at`; (b) o validador cobrava rota→caso, não a recíproca caso→mapa, e o mapa real do `#1382` não listava `ADV-API-21` em `GET /api/v1/expedicao-bff/orders/:id`.
- O Backend atualizou o mapa real do `#1382` (`p1-backend/mapa-rotas-p1-bff.json`, `7c14e1011e78b3b4e75f5257b39977bc719031eef6727397150d72f5f923f354`), incluindo `ADV-API-21` em `GET /api/v1/expedicao-bff/orders/:id`; o manifesto real segue `844275025590091cdd32b10f3e5353b5a1f961b194ed6990069a0401a52359a9`.

## 2. O que mudou

- **`fixtures-g2.json` v1.5 (`95c9ce9dcea2c73f61ed460d1192a36cef0edd11c9e71380bf9d494e03228f82`):**
  - Acrescenta o usuário sintético dedicado `u0000000-0000-4000-8000-0000000000a4` (company A, papel `viewer`, `staff-a-removido@example.invalid`).
  - `sessao_bff_A_removida` passa a usar `a4` (não `a2`): o seed semeia a membership de `a4` em `user_organizations` com `revoked_at` preenchido; `a2` (`A_VIEWER`) permanece com membership ativa.
  - `A_REBAIXADA` e `A_EXPIRADA` seguem com `a1`, e o contrato/observação do seed explicita que gravam somente a divergência de papel ou `expira_em` no passado na sessão, **sem alterar a membership ativa de `a1`**. `A_LOGOUT` continua descartável e `A_AGENT` (`a3`) só é rebaixado pelo fluxo de `ADV-AUTH-07`, com seed reiniciado antes de cada rodada.
  - Nenhum valor literal de segredo; refs de token seguem só como `token_ref` `G2_*`.
- **`validar_suite_g2.mjs` v1.2 (`041da7836cf47cdab28799ab383f29c7ca51236df6aafc0a48edd28cdd3a6208`):**
  - `validarMapa` passa a exigir **reciprocidade caso→mapa** para toda chave de cobertura do manifesto: todo caso da mesma superfície que declara a chave em `rotas[]` precisa constar em `mapa[chave]`; erro `vínculo semântico caso×rota: ... o mapa não lista o caso em ...`.
  - `--self-test` passa de 14 para **15 mutações**: nova mutação remove `ADV-API-21` do mapa planejado em `GET /api/v1/expedicao-bff/orders/:id` e exige reprovação.
- **Docs:** `MATRIZ-ADVERSARIAL-G2.md` (`01f84b55…f37a5a`), `MAPA-ROTA-TESTE.md` (`4888a43d…53e6eb8`), `rodadas/README.md` (`9f29429a…504dc3`) e `validacao-local.txt` (`6634f591…504dfb`) atualizados para v1.8; `SHA256SUMS` passa a 16 arquivos (inclui esta errata).
- **Sem mudança:** `casos-g2.json` (`7a50ef0ab1ab5f50cd41ebfca8c76c7fef0943afcc69cdf21f6c357ee41f888a`, 144 registros = 129 negativos + 14 positivos + 1 readiness; `api_v1_int_v1`: 21 negativos + 1 positivo), `mapa-rotas-g2.json` (`a07c51ed481c9ceaf614e247b96e02f9dfe047683bd439a872c982721479c445`, 64 chaves), `rotas-planejadas-g2.json` (`d110574e8ba77a9f9fc9313c234b76d0b7218c998c10d276c5ff0b0feb45c5f5`, 61 entradas → 64 chaves) e `ERRATA-v1.2.md` … `ERRATA-v1.7.md`.

## 3. Validação executada (saída completa em `validacao-local.txt`)

- `node validar_suite_g2.mjs` (estático planejado) → **144 PENDENTE, 64 chaves, `rc=0`**.
- `--rotas/--mapa` reais: `#1377/#1379` (webhook, 1 rota) → `rc=0`; `#1381` (exchange, 1 rota) → `rc=0`; `#1382` BFF (7 rotas/7 chaves, mapa atualizado `7c14e101…3f354` com `ADV-API-21`) → `rc=0`; combinado dos 9 recortes reais → `rc=0`.
- Cópia temporária do mapa do `#1382` sem `ADV-API-21` → **REPROVADO (1)** por reciprocidade caso→mapa (`rc=1`).
- `--self-test` → **15 mutações reprovadas**, `rc=0`; `--gate` sem rodada → `rc=1`.
- Rodada sintética temporária fora do repo (heads fictícios; **não é PASS G2**): 144/144 PASS → `rc=0` (com planejado e com combinado real); 1 `NAO_MEDIDO` → `rc=1` (2 erros).
- `SHA256SUMS` da pasta confere os **16 arquivos**.

## 4. O que segue pendente (não medido / riscos)

- **Segurança revalidar o delta v1.8** (fixtures v1.5, validador v1.2, docs e `SHA256SUMS`); sem PASS/FAIL de gate.
- **`#1382` sob HOLD** em `cf50641b`: corrigir F-1 (proxy 401 antes das rotas), F-2 (RBAC de `members/:id`), F-3 (CHECK de `expira_em` do token), F-4 (bucket `expedicao-provas`) e F-5 (retenção L5), gerar novo head com CI verde/evidência íntegra, manter `ADV-API-21` no mapa real e revalidar no head exato.
- **Runner `#1380`:** snapshot sincronizado com a v1.8 (fixtures v1.5, validador v1.2, `ERRATA-v1.8.md`; `PROVENIENCIA.json` com 12 arquivos) e teste adicional do contrato de seed; **24/24 testes locais PASS** e eslint 0. O CI do head anterior (`f72925fa`) seguia com `verify`/`invariants`/`e2e`/`build-and-size` em andamento; o novo commit do runner tem CI próprio a acompanhar. `ADV-AUTH-03`, `ADV-AUTH-07`, `ADV-AUTH-P01` e `ADV-API-21` terminam em `NAO_MEDIDO` até existir fonte de staging para `revogado_em`/papel/auditoria/log/Sentry e cifra do token Fleetbase; `ADV-AUTH-14`, `ADV-GATE-*` e `ADV-FILE-*` seguem sem adaptador completo.
- **Staging sintético isolado ausente:** seed executável/idempotente com o contrato v1.5 acima, manifesto real completo (BFF/zona/socket/jobs), config fail-closed e coleta de contagens/auditoria/logs. Sem isso: **0 PASS, 0 rodada real**; a rodada `--gate --rodada` exige 144/144 `PASS` no mesmo head com coassinatura QA + Segurança.
