# Runner adversarial G2 (C-07) — catálogo QA v1.6

Automação da suíte adversarial G2 da nova Expedição: **14 specs de superfície**,
zero dependências (Node ESM puro), derivadas do catálogo do QA na **errata v1.6**
de 26/12/2026 (143 registros: 128 negativos, 14 positivos, 1 readiness
`T2-READY-01`). A v1.6 incorpora as notas de execução da revalidação Segurança
v1.5 (delta v1.5 aceito no catálogo, sem PASS/FAIL de gate): em `ADV-AUTH-20`
os dois `200` (actual e previous) usam duas asserções válidas distintas com
`jti` distintos, `_PREVIOUS` só configurado e >=32, janela <=24 h é
operacional/runbook e a evidência data a remoção do previous e repete com o
valor antigo -> 401; em `ADV-AUTH-19` o roteiro define o identificador real do
bucket de segredo válido antes dos inserts de replay/sessão. A v1.5 trouxe
`ADV-AUTH-20` (F-6: rotação por par de segredos actual+previous, fail-closed),
os dois buckets em `ADV-AUTH-19` e o recorte A-03a/A-03b em
`ADV-AUTH-03/07/P01`; a v1.4 trouxe `ADV-AUTH-19` (F-1), F-4, F-5 e
transporte; a v1.3 trouxe `ADV-AUTH-15..18`; a v1.2 corrigiu o webhook para
`POST /api/v1/expedicao/webhooks/fleetbase/:rota`.
`validar_suite_g2.mjs` segue inalterado.

O runner **não dá veredito de aceite**. Ele mede, registra `RESULTADOS.json` por
caso e só considera um caso `PASS` quando há sonda executada, contrato atendido e
delta de contagens medido nas companies protegidas. O parecer formal continua
exigindo `validar_suite_g2.mjs --gate` + assinatura de QA e Segurança no mesmo head.

## Estrutura

```
qa/expedicao-p1-g2/
  README.md                      este handoff
  catalogo/                      snapshot fiel do catálogo v1.6 do QA
    casos-g2.json                sha256 9459dfdc…38ca50ab
    fixtures-g2.json             sha256 698c93a7…e71ab821 (revisão v1.3: refs do segredo de serviço atual e previous)
    rotas-planejadas-g2.json     sha256 e9aa890f…067726ef
    mapa-rotas-g2.json           sha256 bc3ffc8e…db8adb2c
    validar_suite_g2.mjs         sha256 21507bef…a976c77 (inalterado)
    ERRATA-v1.2.md               sha256 c0b2a314…fdf7a81 (histórico)
    ERRATA-v1.3.md               sha256 a2c80457…bfd0c2 (histórico)
    ERRATA-v1.4.md               sha256 46fcf302…a4c0 (histórico)
    ERRATA-v1.5.md               sha256 1bbcc612…6e314d74 (histórico)
    ERRATA-v1.6.md               sha256 14837659…e796f18b (ver SHA256SUMS da suíte)
    PROVENIENCIA.json            hashes conferidos pelo teste unitário
  runner/
    cli.mjs                      entrada de linha de comando
    lib/                         motor, contagens, estatística, redação, assinatura…
    superficies/index.mjs        14 specs (uma por superfície)
tests/unit/g2-runner.test.mjs    22 testes (cobertura, redação, §1.2, HTTP local, rodada)
```

O snapshot em `catalogo/` não é editado pelo runner. Atualizar só junto com o QA
e regerar `PROVENIENCIA.json` + hashes.

## Como rodar com staging real

Pré-requisitos entregues por Backend/DevOps: head P1 (zona/Nexus/base), URLs do
staging sintético, manifesto **real** de rotas do head medido, fonte de contagens
por company e credenciais sintéticas só por referência `G2_*` no ambiente.

```bash
node qa/expedicao-p1-g2/runner/cli.mjs \
  --rodada /caminho/novo/rodadas/20261227T120000Z-ea461e35 \
  --head-zona  <sha40> --head-nexus <sha40> --head-base <sha40> \
  --operador Testes \
  --rotas /caminho/manifesto-real-de-rotas.json \
  --repo-zona  /caminho/worktree-zona \
  --repo-nexus /caminho/worktree-nexus
```

Depois de 100% PASS, o QA valida com o validador oficial (o `--casos` precisa ser
o `casos-atualizados-g2.json` gerado na rodada, promovido pelo QA):

```bash
node validar_suite_g2.mjs --gate \
  --rodada <rodada> --casos <rodada>/casos-atualizados-g2.json \
  --fixtures <fixtures-g2.json> --rotas <manifesto-real.json> --mapa <mapa-real.json>
```

### Flags do CLI

| flag | obrigatório | efeito |
|---|---|---|
| `--rodada <dir>` | sim | pasta nova; o runner nunca sobrescreve rodada existente |
| `--head-zona`, `--head-nexus`, `--head-base` | sim | SHA-1 de 40 hex minúsculos; gravados em todo registro |
| `--operador <nome>` | sim (ou `G2_OPERADOR`) | quem executou a rodada |
| `--suite <dir>` | não | catálogo alternativo; default `catalogo/` |
| `--rotas <arquivo>` | não | manifesto real de rotas; default `<suite>/rotas-planejadas-g2.json` |
| `--repo-zona <dir>`, `--repo-nexus <dir>` | não | confere `git rev-parse HEAD` igual ao head informado e worktree limpo |
| `--somente-superficie <s>` | não | executa só a superfície; o resto vira `PENDENTE` |
| `--somente-caso <ID>` | não | executa só o caso; o resto vira `PENDENTE` |

Códigos de saída: `0` todos PASS nos critérios objetivos (parecer ainda é de
QA+Segurança), `1` algum FAIL, `2` sem FAIL mas com NAO_MEDIDO/PENDENTE (gate não
fecha), `3` erro de uso/configuração (nada é executado).

### Rodada seca (sem staging)

```bash
node qa/expedicao-p1-g2/runner/cli.mjs --rodada /tmp/g2-seca \
  --head-zona aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa \
  --head-nexus bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb \
  --head-base cccccccccccccccccccccccccccccccccccccccc --operador Testes
# total=143 PASS=0 FAIL=0 NAO_MEDIDO=143 PENDENTE=0  (exit 2)
```

## Contrato de ambiente

Segredos nunca são digitados em argumentos nem gravados: o runner lê valores das
refs `G2_*` do ambiente, mascara o valor literal em tudo (logs, `RESULTADOS.json`,
`RELATORIO.md`) e só registra cabeçalhos redigidos (`Authorization: Bearer ***`,
`Cookie: ***`). Domínios `.invalid` e marcadores `SYNTH-*` das fixtures são
preservados.

### URLs e sessão BFF

| variável | uso |
|---|---|
| `G2_URL_ZONA` | base da API da zona (`/v1/...`, `/public/...` quando pública) |
| `G2_URL_BFF` | base do BFF (`/api/v1/expedicao/...`) |
| `G2_URL_PUBLICO` | base das páginas públicas; fallback `G2_URL_BFF` |
| `G2_COOKIE_SESSAO` | nome do cookie de sessão do console; default `nexus_session` |
| `G2_ORIGEM_BFF` | valor de `Origin` aceito pelo BFF (precondição de mutação) |
| `G2_CSRF_TOKEN` | valor de `X-CSRF-Token` do BFF (precondição de mutação) |
| `G2_OPERADOR` | operador quando `--operador` não é passado |

Credenciais: bearer para `api_key`, `personal_token`, `driver_token`,
`customer_token`, `expired_token` e refs diretas `G2_*`; sessão de console vira
`Cookie: <G2_COOKIE_SESSAO||nexus_session>=<valor>` e mutações no BFF exigem
`G2_ORIGEM_BFF` + `G2_CSRF_TOKEN` (senão `NAO_MEDIDO
ambiente_nao_configurado:origem_e_csrf_bff`).

Refs usadas pelas fixtures (`credenciais_e_tokens`; a revisão v1.2 de fixtures acrescenta `G2_EXPEDICAO_SSO_SERVICE_SECRET`):
`G2_API_KEY_A`, `G2_API_KEY_B`, `G2_API_KEY_SUSPENSA`, `G2_CONSOLE_SESSION_A`,
`G2_CONSOLE_SESSION_B`, `G2_CONSOLE_SESSION_SUSPENSA`, `G2_DRIVER_TOKEN_A1`,
`G2_DRIVER_TOKEN_A2`, `G2_DRIVER_TOKEN_B1`, `G2_DRIVER_TOKEN_SUSPENSA`,
`G2_DRIVER_NDM_DEVICE`, `G2_CUSTOMER_TOKEN_A1`, `G2_CUSTOMER_TOKEN_B1`,
`G2_PERSONAL_TOKEN_A_MANAGER`, `G2_PERSONAL_TOKEN_B_MANAGER`,
`G2_PERSONAL_TOKEN_SUSPENSA`, `G2_PLATFORM_TOKEN_OPS`, `G2_EXPIRED_TOKEN`,
`G2_IDEMPOTENCY_KEY`, `G2_TRACKING_TOKEN_A1`, `G2_TRACKING_TOKEN_B1`,
`G2_TRACKING_TOKEN_S1`, `G2_INSPECTION_TOKEN_A1`, `G2_INSPECTION_TOKEN_B1`,
`G2_PUBLIC_PIN_BRUTEFORCE`, `G2_WEBHOOK_SECRET_A1`, `G2_WEBHOOK_SECRET_B1`,
`G2_WEBHOOK_SECRET_ARCHIVED`, `G2_JWT_KID_OLD`, `G2_EXPEDICAO_SSO_SERVICE_SECRET`.

Refs adicionais para o **contrato real de webhook** (PR #1379, catálogo v1.2):
- `G2_WEBHOOK_ROTA_A1` = token opaco da rota de ingresso ativa do endpoint de A;
- `G2_WEBHOOK_ROTA_INATIVA_A` = token de uma rota inativa/sem company mapeada
  (usado em `ADV-WH-08` para provar 404 uniforme).

Sem `G2_WEBHOOK_ROTA_A1` os casos de webhook ficam `NAO_MEDIDO
depende:ref_G2_WEBHOOK_ROTA_A1`; sem `G2_WEBHOOK_ROTA_INATIVA_A`, `ADV-WH-08`
fica `NAO_MEDIDO depende:ref_G2_WEBHOOK_ROTA_INATIVA_A` (as sondas anteriores
rodam antes). O token nunca é logado; a URL sai como `/webhooks/fleetbase/***`.

Nem toda ref acima tem caso executável hoje; as listadas sustentam as sondas
atuais e as que entram quando as superfícies `depende:*` forem implementadas.

### Exchange SSO no contrato real (errata v1.3/v1.5 + PR #1381)

`POST /api/internal/expedicao/sso/exchange` (origem bff, superfície auth_iam)
já está no manifesto planejado e no recorte real `#1381`; o mapa planejado liga
a rota a `ADV-AUTH-04/05/06/13/15/16/17/18/19/20/P01`. Contrato coberto pelo catálogo:
- auth de serviço `x-internal-secret` contra `EXPEDICAO_SSO_SERVICE_SECRET`
dedicado (>=32 chars; ausente/curto → 503 fail-closed, sem fallback para
`INTERNAL_SECRET`); rotação F-6 (`ADV-AUTH-20`): `EXPEDICAO_SSO_SERVICE_SECRET_PREVIOUS`
opcional (>=32) aceito só na verificação durante a janela <=24 h; somente previous
sem `_PREVIOUS` → 401; atual + previous → ambos 200; atual ausente/<32 → 503
mesmo com previous válido; previous <32 → 503; body `.strict()` só `{assertion}`
(extras → 422), 415/400/413, `Cache-Control: no-store`;
- claims de org/company/papel/escopo conferidos contra `expedicao_conexoes` e
`user_organizations` (divergência → 401 auditado);
- `jti` one-time global (segundo uso e corrida concorrente → 401), sessão curta
(20 min) gravada só como SHA-256, token `exs_` só no servidor do BFF.

Hoje `ADV-AUTH-04/05/06/13/15/16/17/18/19/20` ficam `NAO_MEDIDO` com `depende:*`
(faltam chave/gerador de asserção sintética, segredo de serviço atual+previous,
rate limit config/proxy, allowlist de rede do exchange e config fail-closed do
staging); `ADV-AUTH-03/07` dependem do consumidor BFF/logout/revogação (A-03a;
A-03b terá caso próprio com rota real no PR do BFF); `ADV-AUTH-P01` aguarda fonte
de auditoria e mede só a sessão local `exs_` (A-03a parcial; sozinho não fecha
A-03).

### Fonte de contagens (obrigatória para PASS)

Precedência: `G2_CONTAGENS_URL` > `G2_CONTAGENS_CMD` > `G2_CONTAGENS_ARQUIVO`.
A URL/CMD/arquivo devolve JSON:

```json
{ "companies": { "A": { "...": "..." }, "B": { "...": "..." }, "SUSPENSA": { "...": "..." } } }
```

Cada bucket pode conter contagens por tabela, storage, auditoria, inbox,
timestamps e checksums. O runner guarda hash canônico por company antes/depois
de cada caso e persiste **só caminhos alterados** (sem valores). Sem fonte, ou com
snapshot sem `A`/`B`/`SUSPENSA`, nenhum caso vira PASS (`sem_fonte_de_contagens`,
`snapshot_sem_company_*`, `contagens_http_*`…).

Regras duras:
- `PASS` exige ao menos uma sonda executada e delta medido.
- Negativo: delta em `A`, `B` ou `SUSPENSA` → `FAIL`; delta em `B`/`SUSPENSA` é P0 (`delta_cross_company_p0:B`).
- Positivo/readiness: `B` e `SUSPENSA` protegidas.
- Superfície sem positivo PASS rebaixa negativos PASS para `NAO_MEDIDO controle_positivo_da_superficie_nao_passou`.
- A resposta de toda sonda não pode conter segredo registrado (`segredo_vazado_na_resposta`).
- Sonda com `uniformeCom` exige status, cabeçalhos (mascarando só `Date`/`X-Request-Id`), corpo byte a byte ou mesmo template/tamanho, 5 warmups + ≥50 pares intercalados, |Δ mediana| ≤ 25 ms, IC95% bootstrap dentro de [-50,+50] ms e Mann-Whitney p<0,01 com |Cliff δ|≥0,2 reprovando.

## Rotas: manifesto planejado x real

Cada sonda declara `rota: "METODO padrao"` resolvida **sempre** pelo manifesto
(`--rotas` ou `rotas-planejadas-g2.json`), com expansão de `ALL`/`*` via `cobre[]`
igual ao validador v1.1. Rota ausente no manifesto ⇒ `NAO_MEDIDO
rota_ausente_no_manifesto:<chave>`; nunca PASS vazio. `caminho` literal só é usado
em rotas que devem estar fechadas, CORS ou páginas públicas.

Consequência prática: com o manifesto real, chaves diferentes das planejadas
fazem os casos correspondentes virarem `NAO_MEDIDO`; ao menos um caso de cada
superfície precisa ser reancorado à chave real (ou o QA publica manifesto com as
chaves do catálogo).

### Webhooks no contrato real (errata v1.2 + PR #1379)

`POST /api/v1/expedicao/webhooks/fleetbase/:rota` (origem bff, superfície
webhooks) é a chave do catálogo v1.2, do manifesto planejado e do mapa; a spec
prefere essa chave quando existe no manifesto e cai para a planejada antiga
(`/webhooks/fleetbase`) só se um manifesto v1.1 antigo for passado. Contrato
verificado nas sondas:
- sem cookie; `Content-Type: application/json` obrigatório (415);
- corpo bruto ≤ 256 KiB (413);
- header único `X-Fleetbase-Signature: t=<unix>,v1=<hex hmac_sha256(t.body)>`, sem fallback `Signature` (401);
- janela ±300 s (401); segredo arquivado/rotacionado (401); segredo de outro endpoint (401);
- org/company resolvidas pelo token opaco da rota + `expedicao_conexoes`, nunca pelo payload; `company_uuid` divergente → 401 auditado e zero efeito;
- rota inexistente e rota inativa/sem company → 404 uniforme (estático + §1.2); envelope inválido → 400; método errado → 404/405;
- `ADV-WH-08`: `company_uuid` divergente do mapa → 401 auditado e zero efeito; rota inexistente/inativa → 404 uniforme; payload válido **sem** `company_uuid` é aceito e ingerido em A (resolvido por endpoint + `expedicao_conexoes`, nunca pelo payload);
- `200 {data:{recebido:true,duplicado:false}}`; replay `{duplicado:true,conflito:false}`; mesmo id + payload diferente `{duplicado:true,conflito:true}`; `Cache-Control: no-store`;
- auditoria `expedicao.webhook_*` sem segredo/PII.

Rate limit (429 + `Retry-After`) e concorrência do mesmo `event.id` seguem fora
das sondas automáticas (WH-10 `depende:…`).

## O que roda hoje x o que segue NAO_MEDIDO

42 casos têm sonda (14 superfícies → 143 registros de log por rodada completa),
101 são `NAO_MEDIDO` com motivo `depende:*` explícito na spec. Em rodada seca todos
os 143 ficam `NAO_MEDIDO` (0 PASS).

| superfície | total | com sonda | NAO_MEDIDO direto | observação |
|---|---:|---:|---:|---|
| api_v1_int_v1 | 21 | 14 | 7 | API-01/17/P01 ainda param em `depende:`; positivo P01 depende de fonte de auditoria → gating rebaixa a superfície |
| auth_iam | 21 | 7 | 14 | AUTH-08/10/P01 ainda param em `depende:` (bundle/CSRF/SSO); AUTH-04/05/06/13/15..20 dependem de chave/gerador JWT, segredo de serviço (atual+previous), rate limit/config proxy, allowlist de rede e config fail-closed; AUTH-03/07 dependem do consumidor BFF/logout (A-03a) e A-03b terá caso próprio com rota real no PR do BFF; P01 mede só `exs_` → gating rebaixa a superfície |
| driver_customer | 8 | 8 | 0 | DRV-02/04/CUS-01/DRV-P01 podem PASS; DRV-01/03/CUS-02/DRV-05 param em `depende:` |
| webhooks | 12 | 10 | 2 | WH-01..05/07/08/09/11/P01 cobertos no contrato real v1.2 (WH-08 exige `G2_WEBHOOK_ROTA_INATIVA_A`); WH-06/10 `depende:` |
| arquivos_provas | 12 | 0 | 12 | falta `file_id`/contrato upload/download/URL assinada e gerador de bytes |
| relatorios_exports | 8 | 2 | 6 | REP-02/03 com sonda, mas positivo REP-P01 depende de contrato de export → gating rebaixa |
| jobs_fila_scheduler | 8 | 0 | 8 | sem adapter de fila/worker/scheduler nem fixtures de retenção |
| socket | 8 | 0 | 8 | sem cliente WS/handshake/canais |
| notificacoes | 7 | 0 | 7 | sem contrato de envio/template/push/coletor |
| publico | 9 | 1 | 8 | PUB-02 com sonda, mas PUB-P01 depende de contrato de tracking → gating rebaixa |
| gate_publicacao | 11 | 0 | 11 | faltam cenários Google/CAS/seleção e rotas diretas da zona |
| admin_console | 5 | 0 | 5 | falta admin de sistema 2FA/IP e execução externa à rede |
| config_egress_auditoria | 7 | 0 | 7 | exige captura de DNS/egress, env efetiva, banco/backup/AAD, trilha audit e Sentry |
| licenca_marca_agpl | 6 | 0 | 6 | exige repo AGPL público, scan de licença/segredo e páginas login/Sobre |

**Teto atual de PASS ordinário com staging completo deste contrato: 14** (4 em
`driver_customer` + 10 em `webhooks`, este último exigindo também
`G2_WEBHOOK_ROTA_INATIVA_A`). Para destravar o resto, os próximos incrementos
são: (1) fonte de auditoria para API-P01/AUTH-P01, assim liberando API e AUTH;
(2) contrato de export/tracking para REP-P01/PUB-P01; (3) adapters de arquivos,
jobs, socket, notificações, gate, admin, config e licença.

## Achados de executabilidade (v1.2; herdados da v1.1 onde não corrigidos)

1. IDs de fixture com prefixo não hexadecimal (`w000…`, `u000…`, `p000…` etc.)
   não são UUID válidos; seed precisa gerar UUIDs canônicos.
2. `reports_exports.expira_em` absoluto (`2026-12-27T00:00:00Z`) vira expirado
   depois da meia-noite UTC; seed deve gerar TTL relativo.
3. Faltam refs/fixtures para: viewer/agent A e B, admin de sistema 2FA/IP, chave
   privada/kid para JWT SSO (emissor/gerador sintético), valor de
   `G2_EXPEDICAO_SSO_SERVICE_SECRET` e config fail-closed do exchange no staging,
   token revogado, templates/push/dispositivos de notificação,
   dead-letter/fila/worker/scheduler, canais/eventos socket, coletor de egress,
   vetor AAD/cifra, config Sentry, endpoints de leitura de auditoria, e as rotas
   opacas de webhook (`G2_WEBHOOK_ROTA_A1`, `G2_WEBHOOK_ROTA_INATIVA_A`).
4. Nenhum gerador/bytes dos arquivos sintéticos (JPEG EXIF 20 KB, SVG, polyglot,
   50 MB, `../`), nenhum `file_id` separado de `proof_id`; falta contrato de
   upload/download/URL assinada/TTL.
5. Sem contrato de schema para criação de order, bulk/import/export/for-assign/
   query_config/notificação/gate/webhook event; sem `nexus_order_id`/idempotência
   observável na fixtures.
6. 13 negativos com `rotas: []` não ancoram rota do manifesto; `ADV-GATE-09` diz
   "direto na API base/zona (sem BFF)" mas só declara rotas BFF.
7. Manifesto planejado v1.5 não tem rotas reais de publicação/gate, relações/morph,
   restore, veículos/issues/documents, bulk/import/export, login/logout/SSO,
   members viewer/agent, templates de notificação. Os recortes reais de
   #1377/#1379 (webhook `/webhooks/fleetbase/:rota`) e #1381
   (`/api/internal/expedicao/sso/exchange`) cobrem as 2 rotas reais já
   existentes; o manifesto real completo ainda é pendência do Backend.
8. Tensão de auditoria: fixtures exigem `linhas_audit`/timestamps intactos por
   caso, mas negativas cross-company devem auditar (`api_audit_log`). O snapshot
   precisa separar auditoria de efeito de domínio/inbox, ou o replay de webhook
   (que não deve duplicar efeito) acusa delta em A se gerar linha de auditoria.
9. `validarGate` exige `status: PASS` também no arquivo de catálogo (`--casos`),
   não só em `RESULTADOS.json`; o QA precisa promover `casos-atualizados-g2.json`.
10. Staging não expõe endpoint para atestar head/imagem; o runner valida por
    flags + `git rev-parse`/worktree limpo (`--repo-zona`, `--repo-nexus`).
11. Snapshot não define onde ficam contagens de inbox webhook/auditoria no
    bucket da company (o runner só compara o hash do bucket; campos novos entram
    sem mudar contrato).

## Saída da rodada

`<rodada>/`: `RESULTADOS.json` (metadados + `resultados[]` com status, 3 heads,
comando, saída, `delta_B`, operador, verificador, evidência, `data_utc`, provas e
cabeçalhos redigidos), `RELATORIO.md` (3 heads literais, tabela por item, motivos,
assinaturas pendentes), `logs/<ID>.log`, `casos-atualizados-g2.json`,
`SHA256SUMS` (RELATORIO, RESULTADOS, casos atualizados e todos os logs).

## Testes do runner

```bash
pnpm exec vitest run tests/unit/g2-runner.test.mjs   # 22/22
pnpm exec eslint qa/expedicao-p1-g2/runner tests/unit/g2-runner.test.mjs
```

Cobrem: hashes do snapshot contra `PROVENIENCIA.json`; cobertura exata 143/143
nas 14 specs; redação de segredo/HMAC/query/JSON/PII e preservação de `.invalid`;
estatística §1.2 (mediana, IC, Mann-Whitney/Cliff, amostra insuficiente); delta
zero x cross-company P0; sem fonte de contagens; gating por positivo; `--rotas`
real; servidor HTTP local com `driver_customer` (4 PASS) e `webhooks` no contrato
real v1.2 (10 PASS, replay/duplicado/conflito, 401/404 uniforme/413/415,
`no-store`, token de rota mascarado); CLI seca (143 NAO_MEDIDO, exit 2, não
sobrescreve rodada).
