# BFF P2+ da Expedição — motorista, notificações e público (0401)

**Escopo:** rotas BFF P2+ do contrato G2 v1.16 de propriedade do Backend no
Nexus, complementares ao BFF de domínio `/api/v1/expedicao-bff/**` (P1) e às
rotas de zona (`/v1/**`). Sem dado real, sem deploy/tag; o staging sintético
precisa do seed descrito no fim (valores só no ambiente, nunca em arquivo).

## Rotas

| Rota | Auth | Contrato |
|---|---|---|
| `GET /api/v1/expedicao/driver/orders` | Bearer `ndm_` (sessão de dispositivo) ou token Fleetbase de motorista | `ndm_` válido → 200 `{ data: { pedidos: [] } }` sem token; token Fleetbase → `GET /v1/orders` na zona pela origem padrão validada, resposta sanitizada (sem chave de token/segredo, sem eco do Bearer) e 401/403/404/503 mapeados. Carga de outro motorista/company não aparece (escopo da zona). `no-store`. |
| `POST /api/v1/expedicao/driver/switch-organization` | mesmo Bearer | Troca de organização é sempre negada (403 `forbidden_role`) depois de autenticar; corpo/company de outra org nunca é aceito nem ecoado. Token inválido → 401. |
| `POST /api/v1/expedicao/driver/logout` | Bearer `ndm_` | Revoga a linha em `expedicao_driver_dispositivos` (`revogado_em`/`revogado_motivo`); 204 sem corpo/token; reuso/logout repetido/expirado → 401. |
| `POST /api/v1/expedicao/notifications` | Cookie `nexus_session` + `Origin` + `X-CSRF-Token` | Corpo JSON estrito (`event_id`, `order_id`, `order_ids`, `contact_id`/`contato_id`, `destinatario`, `template`, `company_uuid`, `organization_id`, `user_id`, `push_token`, `opt_out`, `synthetic`). Org/company vêm só da sessão. Contato/usuário/company de outra org, push token ou contato inexistente → 422 sem eco. Dedupe por `(organization_id, event_id)` (replay → 200 `dedupe: true`). `opt_out` (corpo ou contato) grava `status: "opt_out"`, `enviado: false`, 200. `no-store`. |
| `GET /api/v1/expedicao/notifications/:id` | Cookie `nexus_session` | Lê notificação da própria org (sem destinatário/PII); id de outra org ou inexistente → 404 uniforme. Com `?busca=`/`?q=` devolve `{ data: { contatos: [] } }` só com contatos da própria org. `no-store`. |
| `POST /public/tracking/:numero/verify` | anônimo | Corpo estrito `{ pin }`; PIN errado e número inexistente → o MESMO 404 uniforme (status/cabeçalhos/corpo); rate limit em três camadas (SEG-1400-01): global 5000/min + por IP via `ipDoCliente` (10/60 s) + por número em hash SHA-256 (15/60 s) → 429 com `Retry-After`, a mesma janela por IP para A/B/inexistente; trocar `X-Forwarded-For` não zera o balde do número; sem IP não há balde "local" compartilhado; `Cache-Control: no-store`, `Referrer-Policy: no-referrer`. |
| `POST /public/inspection/:token/resposta` | anônimo (token forte) | Corpo `{ resposta, texto?, synthetic? }`; token fraco (<32 chars)/desconhecido/expirado → 404 uniforme sem escrita; token forte ativo grava em `expedicao_inspecao_respostas` e devolve 202 `{ data: { id } }`; rate limit em três camadas (SEG-1400-01): global 5000/min + por IP via `ipDoCliente` (20/60 s) + por token em hash SHA-256 (30/60 s) → 429 + `Retry-After`; `no-store`/`Referrer-Policy`. |

As páginas `GET /public/tracking/:numero` e `GET /public/inspection/:token` são
do Frontend e usam `lib/expedicao-bff/publico.ts`:
`consultarTrackingPublico({ numero, token })` e
`consultarInspecaoPublica({ token, org })` devolvem `null` para 404 uniforme; o
retorno de tracking é `{ numero, status, atualizado_em, eventos[] }` sem GPS
cru, identidade/contato de motorista/cliente, token, storage ou marca; o de
inspeção é `{ formulario: { titulo, descricao }, pode_responder }`. Em
`consultarInspecaoPublica`, quando `org` (query `?org=`) é informado, o helper
confere o slug da organização dona do token e devolve `null` se divergir —
token de B em contexto A → 404 uniforme (ADV-PUB-03).

Os GETs públicos dessas páginas passam pelo rate limit do `proxy.ts`
(`lib/http/limite-publico-expedicao.ts`, SEG-1401-01) antes de renderizar:
global 5000/min + por credencial (número/token em hash, 60/min) + por IP via
`ipDoCliente` (120/min); 429 com `Retry-After` e headers
`Cache-Control: private, no-store` + `Referrer-Policy: no-referrer`. As 4 rotas
(`/public/tracking/:numero`, `/public/tracking/:numero/verify`,
`/public/inspection/:token`, `/public/inspection/:token/resposta`) são as
únicas entradas `/public/*` do allowlist de
`lib/auth/public-paths.ts` (ancoradas em um segmento e `$`).

## Sessão de console e CSRF

- Cookie opaco `nexus_session` conferido por SHA-256 em
  `expedicao_console_sessoes` (expiração/revogação), com membership ativa
  relida em `user_organizations` e org não suspensa em `organizations`.
- A company vem SÓ de `expedicao_conexoes` ATIVA; erro de leitura → 503
  `unavailable`, ausente/inativa → 403 `tenant_suspended` (fail-closed, como
  `carregarConexaoOrg` do #1403).
- Mutações de console exigem `Origin` exato de `EXPEDICAO_BFF_ORIGEM` e
  `X-CSRF-Token` igual a `EXPEDICAO_BFF_CSRF_TOKEN` (comparação em tempo
  constante). Env vazia/curta (CSRF < 16 chars) → 503 fail-closed.
- Papel de escrita aceito nas notificações: `agent`, `vendedor`, `manager`,
  `admin`; `viewer`/`motorista` → 403. Resposta sempre `Cache-Control: no-store`.

## Schema (migration 0401 + baseline + MANIFEST)

Tabelas novas, todas com RLS ligada e ZERO policy (sem grant para
public/anon/authenticated; só service role):

- `expedicao_console_sessoes` — `organization_id`, `user_id`, `token_hash`
  (SHA-256 único), `expira_em`, `revogado_em`/`revogado_motivo`.
- `expedicao_driver_dispositivos` — `organization_id`, `driver_id` (texto),
  `token_hash` único, `expira_em`, `revogado_em`/`revogado_motivo`.
- `expedicao_notificacoes` — `id` texto, `event_id` único por org,
  `order_id`, `contato_id`, `template`, `opt_out`, `status`
  (`enfileirada|opt_out`), `enviado` (CHECK impede opt-out com envio).
- `expedicao_notificacoes_contatos` — contatos de referência por org
  (`contato_id`, `nome`, `email`, `opt_out`).
- `expedicao_tracking_publico` — `numero` único, `token_hash`, `pin_hash`
  (ambos SHA-256; PIN opcional), `status` (`preparando|em_rota|entregue|cancelado`),
  `atualizado_em`, `eventos jsonb` array.
- `expedicao_inspecoes_publicas` — `token_hash` único, `form_id`, `titulo`,
  `descricao`, `status` (`ativa|encerrada`), `expira_em`.
- `expedicao_inspecao_respostas` — `inspecao_id`, `resposta`, `texto`.

## Seed sintético do staging (DevOps/QA; valores só no ambiente)

Nenhum valor de ref é gravado em arquivo/log. Para o staging G2, o seed deve
gravar APENAS hashes SHA-256 dos valores das refs do ambiente:

- `G2_CONSOLE_SESSION_A`/`B`/`SUSPENSA` → `expedicao_console_sessoes`
  (`token_hash = sha256(valor)`, usuário `e0000000-…a1`/`…b1`/`…c1`, org
  A/B/SUSPENSA conforme `G2_ORGANIZACAO_*`, `expira_em` futuro). O app recebe
  também `EXPEDICAO_BFF_ORIGEM` (= `G2_ORIGEM_BFF`) e
  `EXPEDICAO_BFF_CSRF_TOKEN` (= `G2_CSRF_TOKEN`).
- `G2_DRIVER_NDM_DEVICE` (valor no formato `ndm_…`) → `expedicao_driver_dispositivos`
  (`token_hash = sha256(valor)`, org A, driver `d0000000-…a1`, `expira_em` futuro).
- Contatos de referência: `customers` das fixtures v1.7 em
  `expedicao_notificacoes_contatos` (org A/B/SUSPENSA, `contato_id`, nome, email).
- Tracking: linhas `SYNTH-TRK-A-0001`/`B-0001`/`S-0001` com
  `token_hash = sha256(G2_TRACKING_TOKEN_A1|B1|S1)` e `status: em_rota`.
- Inspeção: linhas com `token_hash = sha256(G2_INSPECTION_TOKEN_A1|B1)` e
  `status: ativa`.

Pendente de infraestrutura: `scripts/ci/g2-rota-caso.mjs` precisa descobrir os
route handlers sob `app/public/**` e as page.tsx GET públicas para o manifesto
real exportar as 4 chaves públicas (combinado com Backend 2; o PR de catálogo
`#1398` não muda o scanner para `/public`). `lib/auth/public-paths.ts` precisa
das entradas ancoradas para `/public/tracking/:numero(/verify)` e
`/public/inspection/:token(/resposta)` (Frontend/Backend 2).
