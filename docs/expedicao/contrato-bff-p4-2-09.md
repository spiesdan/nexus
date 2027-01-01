# Contrato BFF P4.2-09 — settings/flags por organização e relatórios sob demanda

**Versão:** `p4209-v1` · **Data:** 01/01/2027 · **Zona:** `spiesdan/nexus-expedicao` P4.2-09 (`8002fbe8`, `docs/EXPEDICAO-P4-2-09-SETTINGS-RELATORIOS.md`) · **BFF:** `spiesdan/nexus` `feat/p4-2-09-bff`, base `049b449b` · **Consumidor:** PR #21 (`spiesdan/nexus-expedicao#21`, `a8985c2c`, `console/app/utils/nexus-p42-09.js`).

## 1. Fronteira

- A UI fala **somente** same-origin com `/api/v1/expedicao-bff/**` (sessão de console + `X-CSRF-Token`/Origin nas mutações); nunca chama a zona nem API key.
- O BFF chama a zona (`/v1/expedicao/settings*|flags*|relatorios*`) **server-to-server** com a credencial da organização decifrada no servidor (`expedicao_conexoes.credencial`, org da sessão de console), `Authorization: Bearer …`, TLS com IP fixado, sem redirect, timeout 8 s e teto de 2 MiB.
- **Allowlist fechada** de 9 operações (sem proxy genérico); query string só com chaves/valores validados no cliente de zona (`limite`, `de`, `ate`).
- Tenant (`organization_id`/`company_uuid`/`tenant`: header, query ou chave de corpo) é **sempre** negado no BFF antes da zona. A company da zona é resolvida pela credencial da organização — o BFF nunca envia tenant.

## 2. Rotas e papéis

| Método | Rota BFF | Papel mínimo | Operação na zona |
|---|---|---|---|
| GET | `/api/v1/expedicao-bff/settings` | `viewer` (`expedicao:read`) | `GET /v1/expedicao/settings` |
| GET | `/api/v1/expedicao-bff/settings/auditoria?limite=50` | `viewer` | `GET /v1/expedicao/settings/auditoria` |
| GET | `/api/v1/expedicao-bff/settings/:categoria` | `viewer` | `GET /v1/expedicao/settings/:categoria` |
| PUT | `/api/v1/expedicao-bff/settings/:categoria` | `manager` (`expedicao:manage`) | `PUT /v1/expedicao/settings/:categoria` |
| GET | `/api/v1/expedicao-bff/flags` | `viewer` | `GET /v1/expedicao/flags` |
| PUT | `/api/v1/expedicao-bff/flags/:flag` | `manager` | `PUT /v1/expedicao/flags/:flag` |
| GET | `/api/v1/expedicao-bff/relatorios/resumo?de&ate` | `viewer` | `GET /v1/expedicao/relatorios/resumo` |
| GET | `/api/v1/expedicao-bff/relatorios/tentativas-entrega?de&ate` | `viewer` | `GET /v1/expedicao/relatorios/tentativas-entrega` |
| GET | `/api/v1/expedicao-bff/relatorios/widgets-home?de&ate` | `viewer` | `GET /v1/expedicao/relatorios/widgets-home` |

`viewer` só lê; `agent` também não escreve configurações/flags (sem `expedicao:manage`; 403 `forbidden_role`); `manager` escreve. Sem sessão → 401 `unauthenticated`. Origin/CSRF nas mutações é o do guard de console (`autenticarConsole`).

## 3. Entrada estrita

- **PUT** exige `Idempotency-Key` `[A-Za-z0-9._:-]{8,200}` (ausente/inválida → 422 `payload_invalido`); não há cache de resposta no BFF porque a operação é naturalmente idempotente na zona (reenviar o mesmo valor é no-op: `alterado:false`/`alterada:false`, sem nova auditoria).
- Corpo: `Content-Type: application/json` (senão 415 `content_type_invalido`), ≤ 16 KiB (413 `payload_muito_grande`), JSON objeto (JSON inválido/vazio → 400 `json_invalido`; lista/null/escalar → 422 `payload_invalido`).
- `PUT settings/:categoria`: objeto `{ "<campo>": valor }` (1..64 chaves); chaves de tenant/protótipo (`company_uuid`, `organization_id`, `tenant`, `__proto__`, `constructor`, …) → 422 `payload_invalido` no BFF; as demais seguem para a allowlist fechada da zona, que responde 422 `configuracao_invalida`/`chave_secreta_proibida` com `erros` por campo.
- `PUT flags/:flag`: exatamente `{"habilitada": true|false}` (qualquer outra chave/tipo → 422 `payload_invalido`).
- `:categoria` casa `^[a-z_]{1,40}$` e `:flag` casa `^[a-z0-9_]{1,60}$`; fora do formato → 404 `categoria_desconhecida`/`flag_desconhecida` sem chamar a zona (igual ao desconhecido).
- Query: `settings`/`flags`/`settings/:categoria` não aceitam query; `settings/auditoria` só `limite` (inteiro 1..200, sem repetição; ausente → default 50 da zona; inválido → 422 `payload_invalido`); relatórios só `de`/`ate` (`YYYY-MM-DD`, sem repetição; malformado → 422 `periodo_invalido`; regra de período/92 dias é da zona). Query fora da allowlist/tenant → 400 `invalid_request`; as chaves são **case-sensitive** (`?LIMITE=`/`?DE=` → 400 `invalid_request`, nunca default silencioso).

## 4. Saída e erros

- Sucesso: `{ data, meta? }` da zona, 200, com `Cache-Control: no-store, private`, `Pragma: no-cache`, `X-Content-Type-Options: nosniff` e `X-Request-Id`.
- **Envelope de erro (dois formatos, os dois lidos pela UI `extrairErro`):** erro de negócio repassado da zona preserva status e `{ error, codigo, erros? }` (string, não objeto) — `erros` é `map<string, mixed>` na zona e escalares são normalizados para texto no BFF (ex.: `periodo_muito_longo` real `{ periodo: 365 }` → `"365"`); erro local do BFF (guarda 401/403/400, CSRF, `Idempotency-Key`, corpo/query, 503) sai no envelope padrão `{ error: { code, message, details? } }` (`fail()`).
- **Headers:** respostas de negócio do BFF P4.2-09 (sucesso, 4xx da zona, 415/413/400/422 locais, 503) levam `Cache-Control: no-store, private`, `Pragma: no-cache`, `X-Content-Type-Options: nosniff` e `X-Request-Id`; as respostas do guard de sessão/CSRF (401/403/400) levam `Cache-Control: no-store` e `X-Request-Id`.
- Erro de negócio da zona (400/404/409/413/415/422/429) é preservado com status (inclui `modulo_desativado` dos relatórios com a flag `p4_2_09_relatorios_settings` desligada, `categoria_desconhecida`, `flag_desconhecida`, `configuracao_invalida`, `chave_secreta_proibida`, `payload_invalido`, `periodo_invalido`, `periodo_muito_longo`).
- 401/403 da zona, 3xx, 5xx, JSON fora do envelope ou conexão/credencial ausente → **503** `{ error: { code: "unavailable", message: "Serviço da Expedição indisponível." } }`, sem detalhe interno.
- Nada de corpo, query, credencial, header ou resposta em log; o BFF não audita valores (a auditoria append-only é da zona, com ator `api_key`).

## 5. Fora do escopo

- Sem migration, sem flag nova, sem UI (Frontend, PR #21) e sem ativar `p4_2_09_relatorios_settings` (default `false`, L10) nem qualquer flag de módulo. Sem deploy/tag.
