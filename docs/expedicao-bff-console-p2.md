# BFF do console da Expedição (`/api/v1/expedicao/**`) — contrato P2+

## Autenticação

- **Console (dois formatos aceitos):** (a) **cookie opaco `nexus_session`** — SHA-256 em `expedicao_console_sessoes` (migração 0401), membership ativa em `user_organizations`, org não suspensa e company em `expedicao_conexoes`; mesmo contrato de `lib/expedicao-bff/console-sessao.ts` (Backend) e é o que o runner do G2 envia; (b) cookie de sessão Supabase (`loadAuthUser()`/`getUser()` + membership + `fn_user_role_in_org`). Papel/escopo mapeados por `mapearPapelSso` (`viewer`/`agent`/`manager`). A company vem só de `expedicao_conexoes` (ativa); org suspensa/cobrança bloqueada/conexão inativa → 403 `tenant_suspended`. Sessão efêmera: não grava token curto nem FK em `expedicao_sso_sessoes`.
- **Mutações (POST/PUT/PATCH/DELETE) com cookie:** exigem `Origin` igual a `EXPEDICAO_BFF_ORIGEM` quando configurado (senão ao origin da própria requisição ou a `EXPEDICAO_CONSOLE_ORIGENS`, separada por vírgula). `X-CSRF-Token` precisa ser idêntico a `EXPEDICAO_BFF_CSRF_TOKEN`, senão a `EXPEDICAO_CONSOLE_CSRF_TOKEN`/`G2_CSRF_TOKEN`, quando definidos (comparação em tempo constante); ausente/diferente → 403. Em produção (`NODE_ENV=production`) sem token configurado → **503 fail-closed** (mesma postura do `console-sessao.ts`); fora de produção (dev/testes) a barreira é same-origin + cookie `SameSite=Strict`/HttpOnly. Origin ausente ou hostil → 403 antes de qualquer efeito.
- **Sem sessão de console:** Bearer (api_key, driver, exs_ apresentado por engano) → 403; anônimo → 401. Exceções: `GET /orders/:id/tracker` aceita Bearer de cliente/motorista (encaminhado à zona) e `POST /reports/export`/`GET /reports/:id`/`GET /exports/:id/download` aceitam sessão de serviço `exs_` (Bearer revalidado por `autenticarSessaoBff`).
- **Tenant:** nunca vem de header/query/body. Headers `X-Org`/`X-Organization-Id`/`X-Company-Uuid`/`X-Tenant` e query `company_uuid`/`organization_id`/`filters`/`filter[...]`/`with`/`sort`/`search` etc. → 400; parâmetro repetido/valor inválido → 422. Campos de tenant no corpo de criação/edição são ignorados ou recusados pelo schema estrito.
- **Respostas autenticadas:** `Cache-Control: no-store`; 404 uniforme (mesmo corpo/cabeçalhos/tempo) para recurso de outra company e inexistente.

## Env para QA/DevOps (staging sintético)

| Ref | Uso |
|---|---|
| `G2_COOKIE_SESSAO` = `nexus_session` | nome do cookie de sessão do console (já é o default do runner) |
| `G2_ORIGEM_BFF` | Origin do console; o app staging deve configurar `EXPEDICAO_BFF_ORIGEM` com o MESMO valor (senão o servidor aceita o origin da própria requisição / `EXPEDICAO_CONSOLE_ORIGENS`) |
| `G2_CSRF_TOKEN` | token anti-CSRF enviado em `X-CSRF-Token`; o app staging PRECISA do MESMO valor em `EXPEDICAO_BFF_CSRF_TOKEN` (contrato do Backend/console-sessao) ou `EXPEDICAO_CONSOLE_CSRF_TOKEN` — em produção sem token configurado as mutações respondem 503 |
| `EXPEDICAO_BFF_ORIGEM` | Origin exato do console aceito nas mutações (alternativa: same-origin da requisição / `EXPEDICAO_CONSOLE_ORIGENS`) |
| `EXPEDICAO_SOCKET_AUTH_KEY` (ou `SOCKETCLUSTER_AUTH_KEY`) | chave HS256 (>=32) do SocketCluster para `GET /socket/auth`; sem ela → 503 |
| `EXPEDICAO_ADMIN_CONSOLE_TOKEN` (opcional, >=32) | token opaco ESTÁTICO de ops/staging aceito em `GET /admin/audit` (nunca vai para o browser; sem ator nominal/2FA/IP allowlist — em produção preferir sessão `exs_` de platform admin ativo, com ator real e MFA) |
| `EXPEDICAO_CONSOLE_ORIGENS` (opcional) | origins extras permitidos, separados por vírgula |

## Rotas

- `GET /orders` (query `busca`, `limit` 1..100; duplicado → 422), `POST /orders` (`Idempotency-Key` obrigatória; corpo `{numero, cliente?, waypoints?, drivers?, notes?}` estrito; 201 no sucesso e no replay; mesma chave com outro pedido → 409);
- `GET /orders/:id` (200 + auditoria positiva; 404 uniforme), `PUT/PATCH /orders/:id` (corpo estrito `{numero?, notes?}`; mass assignment → 422), `DELETE /orders/:id`;
- `GET /orders/:id/tracker` (Bearer cliente/motorista → zona; 401/404 uniforme);
- `POST /orders/:id/publish` (escopo `expedicao:manage`) e `POST /orders/:id/dispatch` (escopo `expedicao:dispatch`): **posse/escopo do pedido antes do gate** (`buscarPedidoBff({sessao, orderId})`; pedido de outra company ou inexistente → 404 uniforme sem linha em `expedicao_outbox` nem auditoria), `Idempotency-Key` obrigatória, gate em memória (origem lateral `X-Expedicao-Origem`/`origem`, flags `force`/`skip_gate`/`pular_gate`/`pular_google_check`/`ignorar_pendencias`/`internal`/`webhook`/`replay`/`bypass`, `cas`/`If-Match`/versão 0, `selecao>200`, `separacao_ok=false`, `conferencia_ok=false`, `simular_complemento_indisponivel`) → 422/409/503 com `details.pendencias[]` (`regra`, `recurso`, `motivo`, `como_resolver`); sucesso registra em `expedicao_outbox` (idempotente, replay devolve a mesma resposta) + auditoria `expedicao.bff_publicacao_autorizada` com `metadata.rota/recurso/company_uuid/resultado`.
- `POST /reports/export` (escopo `expedicao:write`; `query_config`/campos desconhecidos → 422; `formato` csv/json; `company_uuid`/`organization_id`/`filtros` ignorados; resposta sem tenant), `GET /reports/:id` (404 uniforme fechado), `GET /exports/:id/download` (CSV/JSON da própria org, `no-store`, `attachment`, `nosniff`; expirado/inexistente/outra org → 404; retenção em memória com cota de 200 exports POR ORGANIZAÇÃO — a eviction remove só os mais antigos da própria org),
- `POST /files` (multipart campo `file` ou bytes crus; `disk` ≠ `private` → 422; allowlist/magic/8 MiB/EXIF/bucket privado), `GET /files/:id` (proxy), `PATCH /files/:id` (`{nome?}` estrito; posse antes do corpo), `DELETE /files/:id` (remoção lógica), 404 uniforme cross-org;
- `PATCH /members/:id` (escopo `expedicao:manage` + admin ativo da org; `{role}` estrito; último admin → 409);
- `GET /socket/auth` (JWT HS256 5 min, `cid` da company, `adm=false`; `iss: fleetbase-api`/`aud: fleetbase-socket` são os valores fixos exigidos pelo validador do SocketCluster da zona em `socket/lib/rules.js` — protocolo interno, não marca visível/rótulo branco);
- `GET /admin/audit` (só platform admin `exs_` ou `EXPEDICAO_ADMIN_CONSOLE_TOKEN`; lista `api_audit_log` sem metadata, `no-store`; a própria leitura é auditada como `expedicao.admin_auditoria_lida` com ator/IP/user-agent/contagem), `POST /admin/login` e `POST /admin/impersonate` (sempre 403).

## Limites conhecidos

- Pedidos/relatórios dependem da troca SSO da zona (`/int/v1/expedicao/sso/exchange`) para emitir o token curto do usuário; sem ela ou sem origem configurada, as rotas respondem 503 fail-closed. O token não é persistido para sessão efêmera do console.
- Exportações ficam em memória do processo (TTL 15 min, cota de 200 por organização; eviction só da própria org); em múltiplas réplicas o download precisa cair na mesma instância.
- `POST /admin/login`/`impersonate` não existem no BFF de tenant; o admin de sistema vive na zona.
