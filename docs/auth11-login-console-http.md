# Login HTTP do console (ADV-AUTH-11) e página pública Sobre e licenças

**Escopo:** contrato HTTP mínimo para o G2 medir `ADV-AUTH-11` sem enumeração de
conta e página pública `Sobre e licenças` para os casos LIC-01/03/05/P01.

## `POST /api/v1/auth/login`

- Rota pública (sem sessão), ancorada em `/^\/api\/v1\/auth\/login$/` no
  `lib/auth/public-paths.ts`.
- Corpo JSON estrito `{ "email": "...", "password": "..." }` (campo extra → 422,
  `Content-Type` diferente de `application/json` → 415, corpo > 8 KiB → 413).
- Credencial errada (e-mail existente de A/B/company suspensa ou inexistente):
  **mesmo** 401 para todas as categorias:
  `{"error":{"code":"invalid_credentials","message":"E-mail ou senha inválidos."}}`
  com `Cache-Control: no-store`, sem eco do e-mail/senha, sem token; a rota
  aplica piso de 250 ms desde o início da requisição (`PISO_RESPOSTA_FALHA_MS`)
  porque o GoTrue responde rápido quando o e-mail não existe e o tempo
  denunciaria a existência da conta.
- Rate limit/lockout compartilhados com o login do console (`authRateLimited`
  por IP e `contaBloqueadaPorFalhas`/`registrarFalhaDeLogin` por conta, mesmas
  chaves de `AUTH_LIMITS.login`).
- Sucesso: mantém o cookie de sessão do Supabase Auth (`createClient` de
  `lib/supabase/server.ts`); com fator TOTP verificado devolve
  `{ "data": { "mfa_required": true, "challenge_id": "..." } }` (200), senão
  `{ "data": { "user_id": "..." } }` (200), ambos `no-store`.
- Auditoria: `auth.login_failed` / `auth.login_success` /
  `auth.login_rate_limited` com `email_hash`, nunca o e-mail em claro.

Implementação: `app/api/v1/auth/login/route.ts` + `lib/auth/login-console-http.ts`.

## `GET /sobre-e-licencas`

- Página pública (`app/sobre-e-licencas/page.tsx`) que **reutiliza** o
  componente canônico de `/ajuda/sobre` (`components/expedicao/ajuda/sobre-licencas.tsx`),
  sem duplicar texto nem a atribuição aprovada; liberada em
  `/^\/sobre-e-licencas$/`.
- Lê a fonte C-06 do ambiente do operador (`EXPEDICAO_CODIGO_FONTE_URL` https,
  `EXPEDICAO_VERSAO`, `EXPEDICAO_COMMIT`, `EXPEDICAO_DATA_BUILD`) via
  `resolverFontePublica`; com fonte válida mostra versão/commit/data e o link
  literal `Código-fonte (AGPL)` (`href` para o repositório AGPL), sem configuração
  mostra "Não configurado" e não inventa URL. Controlador/DPO/canal aparecem
  como "Não configurado" enquanto o operador não configurar (LGPD); a página
  traz links para Política de Privacidade e Termos de Uso, sem botão de
  consentimento ou caixa pré-marcada (L6).

## Pendências de outros donos

- **Frontend:** já entregue na P3-Fase0 (`app/(public)/login/page.tsx` tem o
  rodapé com `Sobre e licenças` e `Código-fonte (AGPL)`); falta só apontar o
  link de fonte para um commit/tag real (`EXPEDICAO_CODIGO_FONTE_URL` com
  `/commit/<sha>` ou `/tree/`) e o link `Sobre e licenças` para `/sobre-e-licencas`
  (ou manter `/ajuda/sobre`, que é o mesmo componente).
- **QA:** feito no snapshot v1.16 (68 entradas/71 chaves; `ADV-AUTH-11.rotas[]`
  inclui `POST /api/v1/auth/login`), copiado para `qa/expedicao-p1-g2/catalogo/`
  neste PR; `scripts/ci/g2-rota-caso.mjs` passa a descobrir
  `app/api/v1/auth/login/route.ts` e a página `/sobre-e-licencas`.
- **DevOps/staging:** configurar `EXPEDICAO_CODIGO_FONTE_URL` (https, com
  `/commit/<sha>` ou `/tree/`), `EXPEDICAO_VERSAO`, `EXPEDICAO_COMMIT`,
  `EXPEDICAO_DATA_BUILD` para a página mostrar o link literal em vez de
  "Não configurado".
