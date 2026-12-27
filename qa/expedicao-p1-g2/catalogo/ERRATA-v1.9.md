# Errata v1.9 — fixtures v1.6: `usuarios_console[].id` em UUID hexadecimal e registro dos dois bloqueios do runner

**Data:** 27/12/2026 (UTC) · **Autora:** QA (Liderança · gate técnico) · **Status:** delta v1.9 publicado; **144 registros = 129 negativos + 14 controles positivos + 1 readiness (`T2-READY-01`)**, todos `PENDENTE`, **0 PASS emitido**, **0 rodada real**. Produção 5.6.0, dados reais, deploy/tag e `#1373/#1374/#1375` intocados. Delta v1.9 aguarda revalidação da Segurança.

## 1. Origem

- Proposta P6/P7 lado Nexus do Backend (`evidencias-g2/P6-nexus/proposta-adaptador-runner-nexus.md`; `SHA256SUMS` `aa0b199dc45d938f1580477ead8a2232a36bcb7249fa0170cf74b7e61c41b628`, 12/12 OK), confirmada por QA no head `fd9551a80f2342e6a0e81113487a42a7f8b7b226` do `#1382` e na `main 92f97a0a9e1891c001ec04e37daa7e65d4ab406e` do `spiesdan/nexus` (runner `#1380`):
  1. **FIX-1 (runner, P7):** `ctx.requisito(codigo)` em `qa/expedicao-p1-g2/runner/lib/motor.mjs:305-307` sempre lança `SemAmbienteError`. Os 4 casos `ADV-AUTH-03` (`runner/superficies/auth_iam.mjs:150`), `ADV-AUTH-07` (`:270`), `ADV-AUTH-P01` (`:406`) e `ADV-API-21` (`runner/superficies/api_v1_int_v1.mjs:457`) executam as sondas HTTP mas terminam `NAO_MEDIDO` no último `ctx.requisito`. É bloqueio de adaptador do runner, não se resolve no catálogo/fixtures.
  2. **FIX-2 (fixtures):** `fixtures-g2.json` v1.5 usava `u0000000-…` em `usuarios_console[].id` e em `credenciais_e_tokens[].usuario` (`a0..a4`, `b1`, `b2`, `c1`). Não é UUID hexadecimal: `user_organizations.user_id` (`supabase/baseline.sql`, `uuid`), `expedicao_sso_sessoes.user_id` (`supabase/migrations/20261226150000_0399_expedicao_sso_jwt.sql`, `uuid references auth.users`) e o `PATCH /api/v1/expedicao-bff/members/:id` (`UUID_RE` em `app/api/v1/expedicao-bff/members/[id]/route.ts:26,41` → 404) rejeitam `u…`. O caso `ADV-AUTH-07` espera 200 nesse PATCH e o seed Nexus precisa gravar `uuid`.

## 2. O que mudou

- **`fixtures-g2.json` v1.6 (`08c929aa99485f96fbc1894edfa12f9966ed0a4a37f7b81e6104a8f7bb6f4873`; anterior v1.5 `95c9ce9dcea2c73f61ed460d1192a36cef0edd11c9e71380bf9d494e03228f82`):**
  - `usuarios_console[].id` e todas as refs `usuario` passam de `u0000000-0000-4000-8000-0000000000XX` para `e0000000-0000-4000-8000-0000000000XX` (`a0` admin A, `a1` manager A, `a2` viewer A, `a3` agent A, `a4` removido A, `b1` manager B, `b2` viewer B, `c1` manager SUSPENSA) — UUID hexadecimal válido, mesmo mapeamento lógico e determinístico.
  - `versao` `1.5` → `1.6`; `data_utc` → `2026-12-27T10:45:00Z`; regra do contrato de seed atualizada para `(v1.6)` e `e0000000-…a4`.
  - Sem mudança de companies, papéis, e-mails, sessões `exs_`/refs `G2_*`, contagens, casos, mapa ou validador.
- **`ERRATA-v1.9.md`** (este arquivo) e **docs atualizados** (`MATRIZ-ADVERSARIAL-G2.md`, `MAPA-ROTA-TESTE.md`, `rodadas/README.md`, `validacao-local.txt`); **`SHA256SUMS`** passa a 17 arquivos.
- **Sem mudança de hash:** `casos-g2.json` `7a50ef0ab1ab5f50cd41ebfca8c76c7fef0943afcc69cdf21f6c357ee41f888a` (144 registros), `mapa-rotas-g2.json` `a07c51ed481c9ceaf614e247b96e02f9dfe047683bd439a872c982721479c445` (64 chaves), `rotas-planejadas-g2.json` `d110574e8ba77a9f9fc9313c234b76d0b7218c998c10d276c5ff0b0feb45c5f5` (61 entradas → 64 chaves), `validar_suite_g2.mjs` `041da7836cf47cdab28799ab383f29c7ca51236df6aafc0a48edd28cdd3a6208` (v1.2) e erratas v1.2–v1.8.

## 3. Validação executada (saída completa em `validacao-local.txt`)

- `node validar_suite_g2.mjs` → **144 registros, 144 PENDENTE, 64 chaves, OK estático, `rc=0`**; com `--fixtures fixtures-g2.json` idem.
- `--rotas/--mapa` reais disponíveis (combinado de 22 entradas: 9 BFF + 10 zona + 1 socket + 2 jobs) → **OK estático, `rc=0`**.
- `--self-test` → **15 mutações reprovadas**, `rc=0`; `--gate` sem rodada → `rc=1`.
- Conferência das fixtures: `versao=1.6`; 8/8 `usuarios_console[].id` em UUID hexadecimal; todas as refs `usuario` em UUID hexadecimal; `A_REMOVIDA` = `e0000000-0000-4000-8000-0000000000a4` dedicado, diferente de `A_VIEWER` = `e0000000-0000-4000-8000-0000000000a2`; 0 ocorrências de `u0000000`.

## 4. O que segue pendente (não medido / riscos)

- **Segurança revalidar o delta v1.9** (fixtures v1.6, docs e `SHA256SUMS`). Sem PASS/FAIL de gate.
- **FIX-1 (runner, QA):** trocar os 4 `ctx.requisito` por verificação de pós-condição fail-closed (fonte `verificar-pos-condicoes-g2.mjs` com `G2_NEXUS_DB_URL`/artefato de pós-condições: ausência → `NAO_MEDIDO`, booleano falso → `FAIL`; sem remoção silenciosa). Depende de PR no `spiesdan/nexus` com o snapshot do catálogo v1.9 e testes atualizados (`tests/unit/g2-runner.test.mjs`).
- **Sincronização do snapshot no repo `spiesdan/nexus`** (`qa/expedicao-p1-g2/catalogo/` + `PROVENIENCIA.json` + README + testes): ainda em v1.8/fixtures v1.5; PR QA pendente.
- **Evidência histórica `staging-g1/` e seed da zona** referenciam fixtures v1.5 (`95c9ce9d…`); o seed do stack integrado (P3/P5) precisa ser reexecutado 2× com as fixtures v1.6 (`08c929aa…`) e o manifesto vivo correspondente.
- **G2 segue 0 PASS / 144 PENDENTE / 0 rodada real.** Staging integrado (P2), P5/P6 vivos e P4/P7/P8 seguem abertos.
