# BFF P4.2-04 — Turnos/Horas (`/api/v1/expedicao/turnos/**`, `p4204-v1`)

BFF same-origin do console em `spiesdan/nexus` para a zona P4.2-04 (PR #24), atrás
da flag `p4_2_04_turnos=false` (P4.2-09). Contrato normativo em
`docs/expedicao/contrato-p4-2-04-turnos-horas.md` (head `62ec0d76`).

## Superfície (24 operações / 18 route.ts)
| Método | Rota BFF (→ zona `/v1/expedicao/turnos...`) | Papel | Query permitida |
|---|---|---|---|
| GET | `/api/v1/expedicao/turnos` | viewer | de, ate, motorista, status, limite, cursor |
| POST | `/api/v1/expedicao/turnos` | manager | — |
| GET | `/api/v1/expedicao/turnos/auditoria` | viewer | acao, recurso, limite, cursor |
| GET | `/api/v1/expedicao/turnos/horas` | viewer | de, ate, motorista, limite, cursor |
| GET/POST | `/api/v1/expedicao/turnos/intervalos` | viewer / manager | de, ate, motorista, situacao, limite, cursor |
| PATCH/DELETE | `/api/v1/expedicao/turnos/intervalos/{id}` | manager | — |
| GET/POST | `/api/v1/expedicao/turnos/jornadas` | viewer / manager | de, ate, motorista, situacao, limite, cursor |
| PATCH | `/api/v1/expedicao/turnos/jornadas/{id}` | manager | — |
| GET | `/api/v1/expedicao/turnos/disponibilidade` | viewer | motorista, limite, cursor |
| PUT | `/api/v1/expedicao/turnos/disponibilidade/{motorista}` | manager | — |
| POST | `.../disponibilidade/{motorista}/aprovar` / `recusar` | manager | — |
| GET/POST | `/api/v1/expedicao/turnos/ausencias` | viewer / manager | status, motorista, limite, cursor |
| POST | `.../ausencias/{id}/aprovar` / `recusar` | manager | — |
| DELETE | `.../ausencias/{id}` | manager | — |
| GET/PATCH | `/api/v1/expedicao/turnos/{id}` | viewer / manager | — |
| POST | `.../{id}/publicar` / `cancelar` | manager | — |

## Regras (C-01..C-14)
- **Sessão/CSRF/RBAC:** `executarRotaP4204` → `autenticarConsole` em cada handler
  (`expedicao:read` leitura, `expedicao:manage` escrita; viewer/agent → 403
  `forbidden_role`); tenant só da sessão (`requestTentaTenant` do guard).
- **Borda (C-01):** `lib/auth/public-paths.ts` com regex ancorada nas 24 operações
  (nunca prefixo/catch-all; subpath novo/prefixo vizinho/barra dupla/`..` fora).
- **Entrada (C-11/L):** query allowlisted case-sensitive sem repetição (chave
  desconhecida/`timezone`/tenant → 400 `invalid_request`; valor malformado → 422
  `filtro_invalido`); corpo JSON só (415), ≤ 16 KiB (413), inválido/vazio 400,
  lista/null/escalar 422; chaves top-level exatas e tenant/protótipo em qualquer
  nível → 422 `payload_invalido` com `erros` antes da zona; GET/DELETE com corpo
  → 400 `invalid_request`; `Idempotency-Key` obrigatória em mutação
  (`^[A-Za-z0-9._:-]{8,200}$`, 422 `idempotency_key_invalida` com
  `erros.idempotency_key`); id malformado no path → 404 uniforme
  `nao_encontrado` sem chamar a zona.
- **Zona (C-03/C-04/C-05/C-12):** `Authorization: Bearer <credencial da org>`
  decifrada no servidor (`expedicao_conexoes`) + `X-Expedicao-P4204: t,n,v1` +
  `X-Expedicao-P4204-Ator: usuario:<uuid minúsculo da sessão>`; canonical
  `METODO\n<path?query>\n<sha256(corpo)>\n<t>\n<n>\n<ator>` com query em ordem
  ASCII (`encodeURIComponent`) e `bodyBruto` exato; domínio
  `expedicao:p4204:hmac:v1:`; segredo ≥ 32; fallback unsigned SÓ com as duas
  variáveis AUSENTES; presente curta/inválida → 503 sem chamar a zona; origem só
  de `expedicao_conexoes`/env; TLS IP fixado, sem redirect, timeout 8 s, teto
  2 MiB. 401/403/3xx/5xx/envelope estranho → 503 fixo.
- **`meta` da zona repassado sem alterar:** inclui `meta.timezone` (fuso da
  org, `expedicao.fuso_horario`) em toda resposta de lista — GET `/turnos`,
  `/auditoria`, `/intervalos`, `/jornadas`, `/disponibilidade`, `/ausencias` —
  além de `/horas`; a UI lê `meta.timezone` para não cair no default
  `America/Sao_Paulo` em org com fuso próprio (OBS QA/TL, verificar no G5).
- **DELETE sem corpo:** `semCorpo: true` em `DELETE /intervalos/{id}` e
  `DELETE /ausencias/{id}` — corpo vazio (com ou sem `Content-Type`) segue o
  fluxo (exige `Idempotency-Key`, chama a zona); corpo não vazio → 400
  `invalid_request` antes da zona (§4.2; nunca 415 por `Content-Type` ausente).
  GET com corpo → 400 `invalid_request`; GET sem corpo segue.
- **Saída:** `{data, meta?}` (200/201), 204 sem corpo; 4xx de negócio
  (400/404/409/413/415/422/429) preservados; 429 com `Retry-After` inteiro ≥ 1;
  `Idempotency-Replayed: true` repassado; headers `Cache-Control: no-store,
  private`, `Pragma: no-cache`, `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: no-referrer`, `X-Request-Id` opaco em toda resposta
  (inclusive guard/429/503); sem CORS curinga; nada de corpo/query/segredo em log.
- **Rate BFF (C-13):** `exp:bff:p4204:{r|w}:{hmac_sessao}` e `...:org:{hmac_org}`
  (240/600 leitura, 60/120 escrita; janela 60 s; segredo derivado com domínio
  `expedicao:p4204:rate:v1:` a partir de `EXPEDICAO_P4204_RATE_SECRET` ou
  fallback ausente para `EXPEDICAO_P4204_BFF_SECRET` ≥ 32; nunca uuid cru);
  429 `muitas_requisicoes` + `Retry-After`; store indisponível → 503 fail-closed.

## Configuração
`EXPEDICAO_P4204_BFF_SECRET`, `EXPEDICAO_P4204_BFF_SECRET_PREVIOUS`,
`EXPEDICAO_P4204_RATE_SECRET` (nomes iguais aos da zona; `.env.example` só nomes
vazios). Sem migration no BFF; sem flag nova.

## Testes
`tests/unit/expedicao-p4-2-04-servico.test.ts`,
`tests/unit/expedicao-public-paths-guard.test.ts` (allowlist/anchors),
`tests/unit/inventario-delta.test.ts` (419 → 626). G2/C-07: adendo de catálogo
das 24 rotas é da QA (`qa/expedicao-p1-g2/**`).
