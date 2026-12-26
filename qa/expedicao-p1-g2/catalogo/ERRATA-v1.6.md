# Errata v1.6 — catálogo adversarial G2 (C-07) · notas de execução da revalidação v1.5 (sem mudança de contagem)

**Data:** 26/12/2026 (UTC) · **Autora:** QA (Liderança · gate técnico) · **Status:** v1.6 publicada; **143 registros = 128 negativos + 14 controles positivos + 1 readiness (`T2-READY-01`)**, todos `PENDENTE`, **0 PASS emitido**; coassinatura de PASS/FAIL segue reservada ao head exato. Produção 5.6.0, dados reais, deploy/tag/release e `#1373/#1374/#1375` intocados.

## 1. Origem e o que mudou

**Fonte:** [`gates/revalidacao-seguranca-g2-v1.5.md`](../../gates/revalidacao-seguranca-g2-v1.5.md) (sha256 `2f788211d1afe3573b12517f8ab2baec884c5ab593deac3f4e1618fa8ba159bf`): a Segurança **aceitou o delta v1.5 no catálogo, sem PASS/FAIL de gate** (0 PASS, 143 PENDENTE), e registrou notas de execução não bloqueadoras. Esta errata as incorpora ao catálogo e ao roteiro; **a conformidade do delta v1.6 aguarda revalidação da Segurança** — não há PASS.

- **`ADV-AUTH-20` (F-6):** os dois `200` (header com o segredo atual e com o previous) usam **duas asserções válidas distintas com `jti` distintos**; reutilizar a mesma asserção cairia em replay (`ADV-AUTH-18`), não em `200`. `_PREVIOUS` só é aceito quando configurado e ≥32; a janela ≤24 h é operacional (runbook + configuração), não enforcement de código; a evidência registra a data da remoção do `_PREVIOUS` e repete o teste com o valor antigo → `401`.
- **`ADV-AUTH-19` (F-1):** o identificador real do bucket de segredo válido é definido no roteiro **antes dos inserts de replay/sessão** (subject/org após verificar a assinatura, ou credencial por chamador/IP); nunca o hash do segredo único compartilhado.
- **Sem mudança de regras, contagem, mapa, fixtures ou validador:** 143 registros = 128 negativos + 14 positivos + 1 readiness (`auth_iam`: 20 negativos + 1 positivo). `fixtures-g2.json` v1.3 (`698c93a7…`), `mapa-rotas-g2.json` (`bc3ffc8e…`), `rotas-planejadas-g2.json` (`e9aa890f…`) e `validar_suite_g2.mjs` (`21507bef…`) **inalterados** na v1.6. `casos-g2.json`, `MATRIZ-ADVERSARIAL-G2.md`, `MAPA-ROTA-TESTE.md`, `rodadas/README.md`, `validacao-local.txt` e esta errata atualizados; `SHA256SUMS` passa a **14 arquivos**.
- **Roteiro:** [`rodadas/README.md`](rodadas/README.md) ganha a seção "Notas de execução (v1.6)" com as três notas (jti distintos; buckets; config do staging no relatório G1/G2).

## 2. Hashes (sha256)

| Arquivo | v1.5 (anterior) | v1.6 (atual) |
|---|---|---|
| `casos-g2.json` | `7b0b0c4d470c80382b76280af1f3de71eec0cfbbd11ad5c02972be5f7a9f1f8a` | `9459dfdcb1695b2aceaf89d726036bd050f37d016a766fa6f1e75f2c38ca50ab` |
| `MATRIZ-ADVERSARIAL-G2.md` | `9176884f6499e3d86ae390f23ff45e7e8692939cee8ca872ffbc53aef04c8d4d` | `1d91d4effe383a6f33d498dddd719d108e5813a5210550890d4b19ba69190ee4` |
| `MAPA-ROTA-TESTE.md` | `446645374a0b3ac457bcc0f8ea94e9e64f75424f5efd995801ec47d633484a1c` | `f78a7ce4509b8d7baae0c43afe85257c21baab55db5d3c62c474a2d070e82361` |
| `rodadas/README.md` | `b6a827d4c426b3d614704d50975694a4feaaed9a7cb6c7dbedd5fccb0bf53efd` | `22429d41f6dc92090667de1234b62c993e3f046222b57e2cd9598243662b2110` |
| `validacao-local.txt` | `a611dce459ffc340c39cf9e921fe8dc406d77fbb7f1cdba40d1f589307ec2361` | `d0c5ff319e32614d56e03f9c19e967a31d370f4a161c528919ab90a45a473f4f` |
| `ERRATA-v1.6.md` (novo) | — | ver `SHA256SUMS` |

**Sem mudança desde v1.5:** `fixtures-g2.json` `698c93a73e5332dfb09e22a9869cb7911f55169da2d949aa68e96691e71ab821` · `mapa-rotas-g2.json` `bc3ffc8eec5b81f5bb2718482073135557a67715d9168d880e069317db8adb2c` · `rotas-planejadas-g2.json` `e9aa890fae4dbe2236b3bb24eba87d5e00e385778ee270e08b6a2dc3067726ef` · `validar_suite_g2.mjs` `21507befc9134f5c647b2be421b0a9a316f06c916118a1f803a185b8fa976c77` · `ERRATA-v1.5.md` `1bbcc6122e6f85bcbb466785482bccc664390e8b41a4878ec79e5db26e314d74` · `ERRATA-v1.4.md` `46fcf302905da73f7dca1d7fa4fa74aa5eadc277172bd9e2d164c8cf91372815`.

## 3. Validação executada (saída em `validacao-local.txt`)

- `node validar_suite_g2.mjs` → **143 registros/143 `PENDENTE`/57 chaves/`OK estático`**, `rc=0`.
- `--rotas/--mapa` reais de `#1377/#1379` (`rc=0`, 1 rota real/1 chave), de `#1381` (`rc=0`, 1 rota real/1 chave; mapa real ainda só com `04/05/06/13`) e combinado temporário fora do repo (`rc=0`, 2 rotas).
- `--self-test` → 14 mutações reprovadas, `rc=0`; `--gate` sem rodada → `rc=1`.
- Checagem do gate em rodada sintética temporária (fora do repo, heads fictícios, **não é PASS G2**): 143/143 `PASS` com planejado e com o combinado real → `rc=0`; 1 `NAO_MEDIDO` em `ADV-API-01` → `rc=1` (2 erros).
- `SHA256SUMS` da pasta confere os 14 arquivos.

## 4. O que segue pendente (não medido)

- **Segurança revalidar o delta v1.6** (hashes acima); o delta v1.5 está aceito no catálogo, sem PASS/FAIL.
- **Código no head exato:** `#1381 ccd8279a` ainda é o código anterior (segredo/audit antes do rate limit, id `"sso"`, sem `_PREVIOUS`, sem consumidor BFF/logout, sem job L5) e está com `verify=FAILURE`; F-1/F-4/F-5/F-6 sem PASS; A-03a depende de F-1/F-4 evidenciados e A-03b só entra no catálogo com rota real do PR do BFF.
- **CI/relatórios:** `#1379` passou ao head `c03ff00313cab3733c97769057c22f6bca1e8ed4` com checks em andamento (o `verify=FAILURE` era do head anterior `29bac71f`); `#1377 c2b5ccd3` e `#1380 2927df6` pendentes; `RELATORIO.md` dos três PRs ainda com `__CI_STATUS__` literal e contagem 137; mapa real `#1381` ainda só com `ADV-AUTH-04/05/06/13` (precisa de `15/16/17/18/19/20/P01`).
- **Staging/rodada:** manifesto real completo (BFF de domínio, zona, socket, jobs), seed executável/idempotente com refs `G2_EXPEDICAO_SSO_SERVICE_SECRET` e `G2_EXPEDICAO_SSO_SERVICE_SECRET_PREVIOUS` só via ambiente, gerador/chave de asserção SSO sintética, config fail-closed do exchange no staging, gate C-08, staging sintético isolado e adapters do runner. Sem isso, 0 rodada e 0 PASS; a rodada real exigirá 143/143 PASS em `--gate --rodada`.
- **Runner:** o snapshot em `#1380` precisa refletir a v1.6 (143 registros) antes da 1ª rodada real; a sincronização é ato do QA neste turno.
