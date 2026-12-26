# Runner adversarial G2 (C-07) — QA v1.2

Runner de execução da suíte adversarial G2 da Expedição P1 contra **staging isolado e somente com dados sintéticos**. Deriva uma spec por superfície do catálogo QA v1.2 (`catalogo/PROVENIENCIA.json` fixa os hashes do snapshot) e **não emite PASS G2**: o único veredito aceito continua sendo `validar_suite_g2.mjs --gate --rodada <dir>` com 137/137 `PASS` no mesmo head tríplice e assinatura QA + Segurança.

## Arquivos

| Caminho | Papel |
|---|---|
| `qa/expedicao-p1-g2/runner/cli.mjs` | ponto de entrada CLI |
| `qa/expedicao-p1-g2/runner/lib/` | motor HTTP, contagens/snapshots, estatística do 404, redação de segredos/PII, rodada e assinatura HMAC |
| `qa/expedicao-p1-g2/runner/superficies/` | 14 specs, uma por superfície, com `executar(ctx)` ou `naoMedido` explícito |
| `qa/expedicao-p1-g2/catalogo/` | snapshot imutável do catálogo v1.2 (`PROVENIENCIA.json` com sha256) |
| `tests/unit/g2-runner.test.mjs` | 22 testes unitários do runner, sem staging |

## Teste local (sem staging)

```bash
pnpm exec vitest run tests/unit/g2-runner.test.mjs
```

Resultado esperado: **22 PASS** (cobre snapshot/proveniência v1.2, cobertura 137 registros nas 14 specs, redação de segredo/PII, critério numérico do 404, delta P0 em B, gating por controle positivo, rodada íntegra e `--gate`; inclui servidor HTTP local com `driver_customer` (4 PASS) e `webhooks` no contrato real v1.2 (10 PASS, incluindo `ADV-WH-08` reescrito)).

## Cobertura executável atual

**42 registros executáveis + 95 `NAO_MEDIDO` explícitos = 137.** O `NAO_MEDIDO` não é sucesso: bloqueia o gate enquanto o insumo/adaptador não existir.

| Superfície | executáveis | NAO_MEDIDO |
|---|---:|---:|
| api_v1_int_v1 | 14 | 7 |
| auth_iam | 7 | 8 |
| driver_customer | 8 | 0 |
| webhooks | 10 | 2 |
| arquivos_provas | 0 | 12 |
| relatorios_exports | 2 | 6 |
| jobs_fila_scheduler | 0 | 8 |
| socket | 0 | 8 |
| notificacoes | 0 | 7 |
| publico | 1 | 8 |
| gate_publicacao | 0 | 11 |
| admin_console | 0 | 5 |
| config_egress_auditoria | 0 | 7 |
| licenca_marca_agpl | 0 | 6 |

Principais dependências ainda `NAO_MEDIDO` (motivo literal `depende:*` na spec): fixture/contrato de upload, storage e download (`arquivos_provas`, exportações), adaptador de fila/worker/scheduler (`jobs_fila_scheduler`), adaptador socket WS e canais, coletor sintético de notificações/contagens, fixture de pendência Google/CAS/complemento e rotas diretas da zona (`gate_publicacao`), credenciais admin/2FA/IP allowlist/trilha (`admin_console`), captura de egress/DNS/logs/backup/Sentry (`config_egress_auditoria`), repo AGPL público/L1/L6/secret scan (`licenca_marca_agpl`), SSO/JWT e gerador de assinatura (`auth_iam`), coletor controlado de redirect/TLS/rebinding e concorrência do mesmo `event.id` em webhook (`webhooks`).

O handoff completo (contrato de webhook v1.2, fontes de contagens, achados de executabilidade e teto de PASS com staging) está em `qa/expedicao-p1-g2/README.md`.

## Como rodar contra o staging sintético real

Pré-requisitos: staging isolado provisionado pelo DevOps/Backend, seed sintético idempotente conforme `qa/expedicao-p1-g2/fixtures-g2.json`, manifesto real de rotas do head medido e fonte de contagens por company.

1. Resolva as referências `G2_*` **somente no ambiente** (nunca em arquivo, print, issue ou relatório). O runner redige os valores conhecidos; ainda assim não logue o ambiente. Referências de credenciais/tokens usadas pelas fixtures: `G2_API_KEY_A`, `G2_API_KEY_B`, `G2_API_KEY_SUSPENSA`, `G2_CONSOLE_SESSION_A/B/SUSPENSA`, `G2_CUSTOMER_TOKEN_A1/B1`, `G2_DRIVER_TOKEN_A1/A2/B1/SUSPENSA`, `G2_DRIVER_NDM_DEVICE`, `G2_EXPIRED_TOKEN`, `G2_IDEMPOTENCY_KEY`, `G2_JWT_KID_OLD`, `G2_PERSONAL_TOKEN_A_MANAGER/B_MANAGER/SUSPENSA`, `G2_PLATFORM_TOKEN_OPS`, `G2_PUBLIC_PIN_BRUTEFORCE`, `G2_WEBHOOK_SECRET_ARCHIVED`.
2. Variáveis de execução: `G2_URL_BFF`, `G2_URL_ZONA`, `G2_URL_PUBLICO`, `G2_ORIGEM_BFF`, `G2_CSRF_TOKEN`, `G2_COOKIE_SESSAO` (nome do cookie; padrão `nexus_session`), `G2_OPERADOR`, `G2_WEBHOOK_ROTA_A1`, `G2_WEBHOOK_ROTA_INATIVA_A`, `G2_WEBHOOK_SECRET_A1`, `G2_WEBHOOK_SECRET_B1`.
3. Fonte de contagens (precedência): `G2_CONTAGENS_URL` > `G2_CONTAGENS_CMD` > `G2_CONTAGENS_ARQUIVO`. Sem fonte, os casos que exigem delta de contagens ficam `NAO_MEDIDO` (`sem_fonte_de_contagens`) e o gate não fecha.
4. Rode em pasta nova (o runner não sobrescreve rodada existente):

```bash
node qa/expedicao-p1-g2/runner/cli.mjs \
  --rodada  <pasta-nova-da-rodada> \
  --head-zona  <sha40> --head-nexus <sha40> --head-base <sha40> \
  --operador   "<quem-executa>" \
  [--repo-zona <clone-limpo>] [--repo-nexus <clone-limpo>] \
  [--rotas <manifesto-real.json>] \
  [--somente-superficie <s> | --somente-caso <ADV-...>]
```

Sem `--rotas`, usa o manifesto planejado v1.2 do snapshot (não é manifesto do head). Com `--rotas`, resolve as chaves pelo manifesto real; rota ausente vira `NAO_MEDIDO` (`rota_ausente_no_manifesto:*`), nunca PASS vazio.

Códigos de saída: `0` = todos os registros selecionados PASS nos critérios objetivos; `1` = há FAIL; `2` = há `NAO_MEDIDO`/`PENDENTE`; `3` = erro de uso/configuração. `--somente-superficie`/`--somente-caso` não fecha gate (os demais ficam pendentes). Mesmo `0` não é parecer formal: rode `node qa/expedicao-p1-g2/catalogo/validar_suite_g2.mjs --gate --rodada <pasta-nova-da-rodada> --rotas <manifesto-real.json> --mapa <mapa-real.json> --casos <casos-atualizados> --fixtures ...` e submeta à coassinatura QA + Segurança no head exato.

## Limites conhecidos desta entrega

- Staging sintético não existe ainda; em ambiente sem URLs/fixtures o resultado é **137 `NAO_MEDIDO`, 0 PASS** (dry-run local em pasta temporária, 26/12/2026).
- 95 registros dependem de adaptadores/contratos e fixtures ainda não entregues pelo Backend/DevOps; não contam como cobertos.
- BFF de domínio `/api/v1/expedicao-bff/**`, SSO, gate C-08 e manifesto real completo ainda não existem no head; o ingress de webhook de `#1379` é a única rota real hoje e usa `POST /api/v1/expedicao/webhooks/fleetbase/:rota` (já alinhado no catálogo v1.2).
- Sem dado real, sem deploy/tag/release, produção 5.6.0 e `#1373/#1374/#1375` intocados.
