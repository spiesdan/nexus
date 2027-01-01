# Contrato BFF P4.2-08 — rastreio/portal (Live Operations no console + tracking público)

**Versão:** `p4208-v1` · **Data:** 01/01/2027 · **Zona:** `spiesdan/nexus-expedicao` P4.2-08 (main `d076d01b`, contrato `docs/EXPEDICAO-P4-2-08-RASTREIO-PORTAL.md`) · **BFF:** `spiesdan/nexus` `feat/p4-2-08-rastreio-bff`, base `f11bf975`.

## 1. Fronteira

- **Console:** a UI fala somente same-origin com `/api/v1/expedicao/rastreio/**` (sessão de console + Origin/CSRF nas mutações); o BFF chama a zona `/v1/expedicao/rastreio/**` server-to-server com a credencial da organização decifrada no servidor (`expedicao_conexoes.credencial`, org/company da sessão), `Authorization: Bearer …`, TLS com IP fixado, sem redirect, timeout 8 s, teto 2 MiB. **Allowlist fechada** das 6 rotas de console (sem proxy genérico).
- **Público:** `GET /public/tracking/:numero?token=…` e `POST /public/tracking/:numero/verify` (rotas existentes) passam a chamar primeiro a zona nas rotas internas `POST /int/v1/expedicao/rastreio/publico/{consultar,verificar-pin}` com **HMAC `X-Expedicao-P4208`** e `ip_hmac`; o legado Supabase (`expedicao_tracking_publico`, G2) só responde com a organização **desligada** na zona (`p4_2_08_rastreio=false` ou sem conexão ativa que permita ligar o módulo).
- Tenant (`company_uuid`/`organization_id`/`tenant`) é sempre negado no BFF (header/query/body → 400/422) antes da zona; a company da zona é resolvida pela credencial da organização — o BFF nunca envia tenant.
- Sem migration, sem flag nova, sem UI; `p4_2_08_rastreio=false` e `EXPEDICAO_P4208_PROVAS_PUBLICAS=false` seguem default. Ativação em produção fora do escopo (L4/L6/L7/L10 + parecer Jurídico/DPO + D-4/D-5).

## 2. Rotas de console e papéis

| Método | Rota BFF | Papel mínimo | Operação na zona |
|---|---|---|---|
| GET | `/api/v1/expedicao/rastreio/live` | `viewer` (`expedicao:read`) | `GET /v1/expedicao/rastreio/live` |
| GET | `/api/v1/expedicao/rastreio/live/:pedido/posicoes` | `viewer` | `GET /v1/expedicao/rastreio/live/:pedido/posicoes` |
| POST | `/api/v1/expedicao/rastreio/pedidos/:pedido/links` | `manager` (`expedicao:manage`) | `POST /v1/expedicao/rastreio/pedidos/:pedido/links` |
| GET | `/api/v1/expedicao/rastreio/links` | `viewer` | `GET /v1/expedicao/rastreio/links` |
| DELETE | `/api/v1/expedicao/rastreio/links/:id` | `manager` | `DELETE /v1/expedicao/rastreio/links/:id` |
| GET | `/api/v1/expedicao/rastreio/auditoria` | `viewer` | `GET /v1/expedicao/rastreio/auditoria` |

`viewer` só lê; `agent` também não escreve link (sem `expedicao:manage` → 403 `forbidden_role` no servidor); `manager` escreve. Sem sessão → 401 `unauthenticated` (guard `autenticarConsole`; Origin/CSRF nas mutações é o do guard).

## 3. Entrada estrita (console)

- Query **case-sensitive** e só com as chaves de cada rota: `live` → `status`, `motorista`, `desde`, `ate`, `limite`, `cursor`; `posicoes` → `desde`, `ate`, `limite`, `cursor`; `links` → `pedido`, `status`, `limite`, `cursor`; `auditoria` → `limite`, `cursor`; POST/DELETE sem query. Chave desconhecida, maiúscula (`?LIMITE=`) ou repetida → 400 `invalid_request`; valor fora do charset/length → 422 `filtro_invalido`. A regra de negócio (faixa de `limite`, janela ISO-8601 ≤ 24 h, `status` csv ⊆ `{dispatched,started}`, cursor) é da zona, que responde 422 `filtro_invalido`/`janela_invalida`/`cursor_invalido` preservado.
- `:pedido` casa `^[A-Za-z0-9._-]{1,80}$`; `:id` casa `^[0-9a-fA-F-]{1,64}$`. Fora do formato → 404 uniforme (`Pedido não encontrado.` / `Link não encontrado.`, código `nao_encontrado`) sem chamar a zona.
- `POST …/links`: `Content-Type: application/json` (senão 415 `content_type_invalido`), corpo ≤ 16 KiB (413 `payload_muito_grande`), JSON objeto (inválido/vazio → 400 `json_invalido`; lista/null → 422 `payload_invalido`). Só as chaves `validade_minutos`, `exigir_pin`, `pin`, `expor_provas` (qualquer chave extra, de tenant ou `__proto__` → 422 `payload_invalido` com `erros` por campo antes da zona; a validação de tipo/faixa e as regras de `pin`/`expor_provas` são da zona: 422 `payload_invalido`/`provas_desabilitadas` com `erros`). `Idempotency-Key` é opcional; se presente, `[A-Za-z0-9._:-]{8,200}` (inválida → 422 `payload_invalido`). Repetir o POST cria novo link (a zona é dona do limite de 3/pedido e 500/org → 409 `limite_de_links`; pedido da org fora de rota → 409 `pedido_fora_de_rota`; de outra org/inexistente → 404 `nao_encontrado`).
- `ip_hmac` não se aplica ao console; o corpo/query nunca carrega tenant, token de sessão ou API key.

## 4. Saída e erros (console)

- Sucesso: `{ data, meta? }` da zona — 200 nas leituras, **201** no `POST …/links` (**única vez** em que o `token` aparece em claro; nunca em log, `Location` ou `meta`), **204** sem corpo no `DELETE …/links/:id` (idempotente).
- Erro **sempre flat** `{ error: <string>, codigo: <slug>, erros?: { campo: motivo } }` — inclusive respostas do guard de sessão/CSRF (o BFF converte o `fail()` local `{error:{code,message}}` para `{error,codigo}`): 400 `invalid_request`/`json_invalido`, 401 `unauthenticated`, 403 `forbidden_role`/`csrf_origin_invalido`/`csrf_token_invalido`, 404 `nao_encontrado`/`modulo_desativado`, 409 `pedido_fora_de_rota`/`limite_de_links`, 413 `payload_muito_grande`, 415 `content_type_invalido`, 422 `payload_invalido`/`filtro_invalido`/`janela_invalida`/`cursor_invalido`/`provas_desabilitadas`, 429 `muitas_requisicoes`, 503 `indisponivel`.
- 4xx de negócio da zona são preservados com status e envelope (`erros` escalares normalizados para texto; `429` repassa `Retry-After` inteiro ≥ 1). 401/403 da zona (credencial errada), 3xx, 5xx, JSON fora do envelope, conexão/credencial ausente → **503** `{ error: "Rastreamento indisponível.", codigo: "indisponivel" }` sem detalhe.
- Headers em todas as respostas (sucesso e erro, inclusive guard): `Cache-Control: no-store, private`, `Pragma: no-cache`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Request-Id`.
- Nada de corpo, query, credencial, token, PIN ou resposta em log.

## 5. Público — `GET /public/tracking/:numero?token=…`

- **1ª camada de rate limit (B-01, ponto único):** o GET do tracking consome SEMPRE no próprio handler `consumirLimitePublico(headers, "tracking_get", 120, 60, numero)` — global 5000/min + IP 120/min + credencial número 60/min nos buckets `exp:publico:get:*`. O proxy não consome `tracking_get` e nenhum header/marcador pula a checagem (`x-expedicao-rate-get` forjado é saneado no proxy e ignorado no handler); o matcher do proxy inclui `/public/:path*`, então `/public/tracking/x1.js|.mjs|.css` e `/public/inspection/...` também passam pelo proxy (a inspeção continua limitada lá em `inspection_get`). Estouro → **429** com `Retry-After` e headers `no-store`/`no-referrer`/`nosniff`, sem token/número no corpo.
- **Consulta à zona:** `POST /int/v1/expedicao/rastreio/publico/consultar`, `Content-Type: application/json`, ≤ 4 KiB, chaves exatas `{numero, token, pin?, comprovante_pin?, ip_hmac, ip_key_id?}` (`pin`/`comprovante_pin` só strings plausíveis — C-03: ausente/malformado em link com PIN → 404 uniforme, nunca 422).
  - **HMAC** `X-Expedicao-P4208: t=<unix>,n=<nonce>,v1=<hex64>`; canonical `POST\n<int path>\n<sha256(body)>\n<t>\n<n>`; segredo `EXPEDICAO_P4208_BFF_SECRET` (≥ 32; `_PREVIOUS` na rotação), nonce aleatório de 16 bytes (base64url) por requisição, `t` = relógio UTC, skew ≤ 60 s validado pela zona; anti-replay (SET NX) é da zona. O corpo assinado é **exatamente** o corpo enviado (`bodyBruto`). O BFF não tem segredo válido → não chama a zona: segue o caminho legado com a trava de flag (§6); a zona sem segredo responde 503, que o BFF propaga.
  - **`ip_hmac`** = HMAC-SHA256 hex do IP normalizado (`ipDoCliente` → `normalizarIpP4208`: `net.isIP`, sem zona/porta/colchetes, IPv4 mapeado reduzido, minúsculas) com `EXPEDICAO_P4208_IP_HMAC_SECRET` (≥ 32; `_PREVIOUS`); `ip_key_id` = `EXPEDICAO_P4208_IP_KEY_ID` (1..32 chars) quando válido. **Nunca** o IP cru, `X-Forwarded-For`/`X-Real-IP` não são repassados. IP presente sem segredo dedicado válido → **503 fail-closed** (C-04), sem chamar a zona; sem IP aproveitável → `ip_hmac` omitido (a zona mantém limites por token/número/global e a 1ª camada do BFF cobre o IP; ver §9).
- **Resposta da zona (200):** revalidada no BFF contra a allowlist fechada §4.2 antes de renderizar — chaves exatas `numero` (igual ao pedido), `status` ∈ `{preparando, em_rota, entregue, cancelado}`, `status_rotulo?`, `atualizado_em`, `em_rota?`, `expira_em?`, `janela?` (map de strings curtas), `instrucoes?[{codigo,texto}]` (≤ 20), `eventos[{descricao,criado_em}]` (≤ 50), `provas?[{tipo,criado_em,url_assinada,expira_em}]` (≤ 20), `marca?{nome,logo_url,cor_primaria,rodape_legal}`, `controlador?`, `dpo?`, `politica?`. Qualquer chave fora da lista (PII, GPS, ids internos, notas) ou tipo errado → **503 fail-closed** (nunca repassa o corpo cru). A página usa `marca.nome` da zona quando presente, com fallback `marcaDaSaida(null)`; `controlador`/`dpo`/`politica` são condicionais (hoje ausentes — não inventados).
- **404 uniforme:** `nao_encontrado` da zona, token/numero inválidos/ausentes, link expirado/revogado/PIN errado/ausente/malformado, pedido fora de rota, módulo desligado — mesma página constante, mesmos headers (`content-type`, `private, no-store`, `no-referrer`, `nosniff`, `x-robots-tag`) e sem ecoar número/token.
- **429** da zona (ou do rate do BFF) → 429 com `Retry-After`. **503** (zona fora, cache/DB, HMAC rejeitado `401`, envelope inesperado, config) → página constante 503 `no-store`/`no-referrer`/`nosniff` — sem fallback silencioso.
- Cookie `comprovante_pin` (quando presente) é lido da requisição e enviado como `comprovante_pin` no corpo do `consultar`.

## 6. Coexistência com o legado Supabase (condição vinculante do #20)

- A zona responde o **mesmo 404 uniforme** para org desligada, link expirado/revogado/token/PIN errado. Por isso o BFF só cai no legado (`expedicao_tracking_publico`, linhas G2) depois de o 404 da zona ocorrer **e** a organização dona da linha legada estar **desligada** na zona: `carregarConexaoOrgParaFlag(organization_id)` devolve `sem_conexao` (linha ausente/inativa) → desligada; com conexão → `GET /v1/expedicao/flags` (credencial da org, server-side) e `p4_2_08_rastreio.habilitada === true` → **ligada, sem fallback** (resultado 404 uniforme). Erro de leitura do banco ou de decifra da credencial → `indisponivel` (**503 fail-closed**, nunca desligado/legado — B-02); credencial ausente, erro HTTP, envelope inesperado ou transporte → também **503 fail-closed**. `carregarConexaoOrg` (throw único) permanece intocado para os guards de console (`tenant_suspended`).
- **Token legado (OBS RQA):** o token do link P4.2-08 precisa casar `^[A-Za-z0-9._~-]{8,200}$` para ir à zona. Token legado fora desse formato/charset (ex.: base64 com `+`, `/`, `=` ou 201..512 chars) NÃO chama a zona: vai direto ao legado G2 com a trava de flag (limite legado 8..512 preservado); acima de 512 → 404 uniforme.
- `429` e `503` da zona nunca caem no legado.
- Sem segredo HMAC configurado no BFF (`EXPEDICAO_P4208_BFF_SECRET` ausente/curto) a zona não é chamada; o legado só responde com a mesma trava de flag (consulta de flags pela conexão da org; sem conexão → desligada).
- O legado devolve o mínimo `{numero, status, atualizado_em, eventos}` (status fora do vocabulário → `em_rota`, comportamento G2 mantido) e PIN por hash SHA-256 como antes (`^\\d{6}$`).

## 7. Público — `POST /public/tracking/:numero` (form sem JS) e `POST /public/tracking/:numero/verify` (JSON)

- **Form HTML sem JavaScript (D-9/ADV-PUB-07/08):** `POST /public/tracking/:numero?token=…` com `Content-Type: application/x-www-form-urlencoded` e campo `pin` (o `<form method="post" action="">` posta no próprio URL; o token fica na query, nunca em `action`/`input`/HTML). Mesma 1ª camada de rate do verify (global POST 5000/min + IP 10/60 s + número 15/min → 429 `Retry-After`). Sucesso → cookie `comprovante_pin` (`HttpOnly; Secure; SameSite=Lax; Path=/public/tracking; Max-Age ≤ 600`) + **303 See Other** (`Location: /public/tracking/:numero?token=…`, PRG sem corpo). PIN errado/ausente/malformado ou link inválido → o MESMO 404 uniforme HTML do GET (nunca 422 no caminho do form, D-9); 429/503 propagam; corpo > 2 KiB → 413, tipo ≠ form → 415 (texto público uniforme, sem eco).
- **JSON `POST /public/tracking/:numero/verify`:** mantém corpo compatível `{pin}` e sucesso `{data:{numero}}`; aceita `{pin,token}` e `?token=` (token do corpo tem precedência); com token chama `verificar-pin` da zona e grava o mesmo cookie; sem token (cliente legado) vale o legado G2 com a trava de flag. Corpo JSON estrito ≤ 2 KiB (415/413/400/422 como antes); `pin` 1..64 chars, `token` opcional 1..200.
- **Sinal de PIN requerido:** a zona responde o mesmo 404 uniforme para link inexistente/expirado/revogado/token errado/PIN ausente/malformado/errado (C-03/§4.1.1) — não há oráculo de existência. O BFF mantém `consultarTrackingPublico → TrackingPublico | null` (sem sinal distinto de "PIN requerido"); um form de PIN, se exibido, faz parte da página uniforme (não só para links com PIN).
- **1ª camada:** global POST 5000/min + IP 10/60 s (`ipDoCliente`) + credencial número 15/min (`consumirLimitePublico`); estouro → 429 `rate_limited` com `Retry-After`.
- Com token plausível: `POST /int/v1/expedicao/rastreio/publico/verificar-pin` (mesmo HMAC e `ip_hmac`), corpo `{numero, token, pin?, ip_hmac?, ip_key_id?}`; `pin` só vai se casar `^\\d{6}$` (C-03: PIN malformado não é 422 — vai sem `pin` e a zona responde 404 uniforme). Sucesso 200 `{data:{comprovante_pin, expira_em}}` → o BFF grava o comprovante em cookie **`comprovante_pin=<opaco>; HttpOnly; Secure; SameSite=Lax; Path=/public/tracking; Max-Age=≤600`** (nunca em JSON, log ou JS) e responde `{data:{numero}}` com `no-store`/`no-referrer`/`nosniff`.
- 404 uniforme (link sem PIN, PIN errado, expirado/revogado, número divergente) → mesmo 404; 429 da zona → 429 `Retry-After`; 503 → 503. Sem token (cliente legado) ou após 404/`nao_configurada` → legado G2 com a trava de flag do §6 (sem cookie).

## 8. Configuração (nomes no `.env.example`; valores vazios)

`EXPEDICAO_P4208_BFF_SECRET`, `EXPEDICAO_P4208_BFF_SECRET_PREVIOUS`, `EXPEDICAO_P4208_IP_HMAC_SECRET`, `EXPEDICAO_P4208_IP_HMAC_SECRET_PREVIOUS`, `EXPEDICAO_P4208_IP_KEY_ID` (e `EXPEDICAO_ZONA_ORIGEM_PADRAO`, já existente, para a origem da zona). Segredos nunca em resposta/log; segredo ausente/curto → 503/nao_configurada (nunca fallback inseguro).

## 9. Observações não bloqueantes / não medido

- `ip_hmac` omitido quando não há IP válido no request (a zona, por contrato, também pula o bucket de IP sem `ip_hmac`; restam token/número/global e a 1ª camada do BFF).
- `Idempotency-Key` é validada mas não cacheada no BFF (o POST cria novo link na zona por desenho; a idempotência de rede é do cliente).
- Testes de rota mockam `autenticarConsole`/transporte; não há chamada real à zona nem UI neste PR. Integração viva BFF↔zona, Redis real, deploy e ativação de flag não medidos.
- Sem tag/release/deploy; produção/staging intocados; dados sintéticos.
