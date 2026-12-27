---
impacto: capacidade_nova
secao: adicionado
titulo: BFF do console da Expedição (P2+) — pedidos, tracker, publicação, relatórios, arquivos, membros, socket e admin
---

- **Rotas novas em `/api/v1/expedicao/...`** (sessão de console com cookie Supabase + CSRF/Origin; company só de `expedicao_conexoes`):
  - `GET/POST /orders`, `GET/PUT/PATCH/DELETE /orders/:id` (lista/busca escopada, criação idempotente por `Idempotency-Key` com corpo estrito, 404 uniforme cross-company, auditoria de leitura);
  - `GET /orders/:id/tracker` (token Bearer de cliente/motorista encaminhado à zona; 401/404 uniforme; sessão de console como alternativa);
  - `POST /orders/:id/publish` e `POST /orders/:id/dispatch` (gate C-08: flags de burla, origem lateral, CAS/If-Match e regras seleção/separação/conferência → 422/409/503 com pendências `regra`/`recurso`/`como_resolver`; registro idempotente em `expedicao_outbox` + auditoria positiva);
  - `POST /reports/export`, `GET /reports/:id` (superfície fechada 404 uniforme), `GET /exports/:id/download` (CSV/JSON privado e efêmero, `no-store`, só da própria org; `query_config`/SQL/joins → 422);
  - `POST /files` (multipart ou bytes crus, allowlist MIME/magic, 8 MiB, remoção de EXIF, bucket privado `expedicao-provas`) e `GET/PATCH/DELETE /files/:id` (proxy `attachment`/`nosniff`/`no-store`, metadados estritos, remoção lógica, 404 uniforme);
  - `PATCH /members/:id` (mesma guarda de admin/último admin da rota BFF v2; corpo estrito);
  - `GET /socket/auth` (JWT HS256 curto do SocketCluster preso à company; 503 sem chave);
  - `GET /admin/audit`, `POST /admin/login`, `POST /admin/impersonate` (fail-closed: anônimo/tenant/sem sessão admin → 403; audit 200 `no-store` só para platform admin ou token admin configurado; sem platform token).
- **Autenticação/CSRF do console** em `lib/expedicao-bff/console-auth.ts`: cookie de sessão Supabase validado por `getUser()`, Origin obrigatório igual ao origin da requisição (ou `EXPEDICAO_CONSOLE_ORIGENS`) e `X-CSRF-Token` conferido contra `EXPEDICAO_CONSOLE_CSRF_TOKEN`/`G2_CSRF_TOKEN` quando configurado; Bearer em rota de console → 403; headers/query de tenant → 400.
- **Env novas:** `EXPEDICAO_CONSOLE_CSRF_TOKEN` (opcional; ausente valida só same-origin) e `EXPEDICAO_SOCKET_AUTH_KEY` (chave HS256 do SocketCluster). `EXPEDICAO_CONSOLE_ORIGENS` (lista separada por vírgula, opcional) e `EXPEDICAO_ADMIN_CONSOLE_TOKEN` (token opaco de admin do console, opcional).
- **Sessão efêmera do console**: `SessaoSsoValidada.efemera` evita gravar token curto/`session_id` com FK para `expedicao_sso_sessoes` (nada persistido por sessão de console).
- **Sem migration**: usa tabelas existentes (`expedicao_outbox`, `expedicao_bff_arquivos`, `api_audit_log`). Relatórios exportados ficam em memória por processo (TTL 15 min, máx. 200), privados e efêmeros.
