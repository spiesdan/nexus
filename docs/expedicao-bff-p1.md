# BFF de domínio da Expedição — contrato P1 (`/api/v1/expedicao-bff/**`)

**Escopo:** P1 (ponte MIT). UI/app fala só com o BFF; a zona AGPL só é alcançada
pelo servidor. Nenhum dado real, nenhum platform token/credencial no browser.

## Autenticação e tenancy

- Toda rota exige `Authorization: Bearer exs_...` (sessão SSO curta emitida por
  `POST /api/internal/expedicao/sso/exchange`), revalidada a cada requisição por
  `validarSessaoSso` (company/conexão ativa, membership aceita, papel+scope
  atuais). Logout/rebaixamento/remoção → 401 imediato, sem cache.
- O namespace `/api/v1/expedicao-bff/` é liberado no `proxy.ts` apenas para a
  chamada servidor-a-servidor com Bearer `exs_` chegar à rota; a autenticação
  continua sendo o Bearer revalidado dentro da rota (`autenticarSessaoBff`), que
  também aplica o gate de cobrança. Cookie de sessão do Nexus não autentica o
  BFF e o token nunca vai ao browser.
- Organização e company vêm **só** da sessão. Headers `X-Org`/`X-Organization-Id`/
  `X-Company-Uuid`/`X-Tenant`, query com `organization_id`/`company_uuid`/`with`/
  `expand`/`filters`/`sort`/`morph`/`debug` e campos extras no body são
  rejeitados (400/422). Recurso de outra org → 404 uniforme.
- Respostas autenticadas: `Cache-Control: no-store`.

## Rotas

| Rota | Escopo | Descrição |
|---|---|---|
| `GET /api/v1/expedicao-bff/session` | `expedicao:read` | Devolve `session_id`, `user_id`, `organization_id`, `company_uuid`, `papel`, `scope`, `expira_em`; nunca o token. |
| `POST /api/v1/expedicao-bff/session/logout` | sessão válida | Revoga a sessão `exs_` e o token curto Fleetbase da sessão. |
| `PATCH /api/v1/expedicao-bff/members/:id` | `expedicao:manage` + admin da org | Corpo estrito `{ "role": "viewer" \| "agent" \| "manager" }`; exige `user_organizations.role = 'admin'` ativo (não basta o papel SSO `manager`), espelhando `team/[user_id]`; não rebaixa o último admin (contagem só em `role = 'admin'`); alvo de outra org → 404. |
| `GET /api/v1/expedicao-bff/orders/:id` | `expedicao:read` | Lê o pedido na zona com token curto Fleetbase só no servidor; resposta sanitizada sem token/segredo; outra company → 404. |
| `POST /api/v1/expedicao-bff/orders/:id/publish` | `expedicao:manage` | Exige `Idempotency-Key` e corpo `{ "versao": <int> }`. Gate fail-closed: pendência → 422 `unprocessable_entity` com `details.pendencias[]`; versão divergente → 409; complemento/segredo ausente → 503; só passa com grant HMAC curto (`x-nexus-gate`). Replay devolve o mesmo resultado. |
| `POST /api/v1/expedicao-bff/files` | `expedicao:write` | Corpo = bytes; `Content-Type` JPEG/PNG/WebP/PDF; nome em `X-Expedicao-Filename`. Valida magic bytes, 8 MiB, nome e remove metadados; grava só no bucket privado `expedicao-provas`. |
| `GET /api/v1/expedicao-bff/files/:id` | `expedicao:read` | Proxy autorizado da org; `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`, `Cache-Control: private, no-store`; outra org → 404. |

## Segredos e configuração (servidor)

- `EXPEDICAO_CRED_AES_KEYS`/`_KID`: cifra AES-256-GCM das credenciais/segredos
  por org (AAD `organization_id`) e do token curto Fleetbase (AAD
  `organization_id:session_id`).
- `EXPEDICAO_SSO_JWT_KEYS`/`_KID` e `EXPEDICAO_SSO_SERVICE_SECRET` (`_PREVIOUS`
  ≤24 h): asserção SSO curta e troca interna.
- `EXPEDICAO_ZONA_ORIGEM_PADRAO` (opcional; HTTPS validada contra SSRF/DNS, IP
  fixado, sem redirect) quando a conexão da org não define `origem_url`.
- `EXPEDICAO_GATE_SIGNING_SECRET` (≥32 chars): grant HMAC do gate C-08; ausente/
  curto fecha a publicação (503).
- `EXPEDICAO_GATE_COMPLEMENTO_URL`/`_SECRET`: complemento Nexus que devolve
  `{ versao_atual, pendencias[] }`; sem configuração o gate fecha (503).
- `EXPEDICAO_BFF_TOKENS_RETENTION_DAYS`: retenção L5 (dias após
  `expira_em`/`revogado_em`) dos tokens curtos Fleetbase no cron
  `data-retention`; vazio = 7 dias, piso 1.
- `EXPEDICAO_BFF_ARQUIVOS_RETENTION_DAYS`: tempo de vida dos arquivos/provas em
  `expedicao_bff_arquivos`/bucket `expedicao-provas` (vira `expira_em` no
  upload e é expurgado pelo cron `data-retention`); vazio = 30 dias, piso 1.

## C-04 — arquivos privados e L5

- O bucket `expedicao-provas` é provisionado de forma idempotente pela
  migration 0400/baseline (`public=false`, limite 8 MiB, allowlist JPEG/PNG/
  WebP/PDF) e não tem policy em `storage.objects` para anon/authenticated: só
  service role no upload/download pelo proxy BFF da org.
- Todo arquivo nasce com `expira_em` obrigatório (CHECK `> created_at`). O
  cron `data-retention` expurga em lotes, removendo primeiro o objeto do bucket
  e só então o metadado; falha do storage preserva o metadado (fail-closed) e
  repete a remoção idempotente no próximo ciclo.
- Tokens curtos Fleetbase expirados ou revogados além do prazo são expurgados
  por `fn_expedicao_bff_tokens_expurgar` (fail-closed para prazo/limite nulo ou
  <=0, só service role).

## C-08 — enforcement na zona

O BFF só chama a publicação da zona com `x-nexus-gate` assinado (org, company,
order, ação, versão, `exp ≤ 60 s`). A chamada direta à API base sem grant válido
é recusada pela zona; essa perna (validação do grant/rota de publicação
fechada) vive no repo AGPL e precisa de teste negativo próprio no staging G2 —
não é provada por este repo MIT.
