# BFF de Pedidos do console — Fase 1 (leitura) e fuso da organização

**Versão:** `pedidos-f1-v1` · **Data:** 02/01/2027 · **Base:** `spiesdan/nexus` `main` `76fe700e` (v5.10.1). **Sem migration, sem escrita, sem UI.**

## 1. Rotas

| Rota | O quê |
|---|---|
| `GET /api/v1/expedicao-bff/commercial-orders` | Lista paginada de pedidos comercial (`commercial_orders`) da organização da sessão. |
| `GET /api/v1/expedicao-bff/commercial-orders/:id` | Detalhe do pedido: `pedido`, `itens` ordenados por `posicao`, `contato` mínimo projetado e `totais` derivados no servidor. |

Sessão de console via `autenticarConsole({ escopo: "expedicao:read" })`; tenant sempre de `sessao.organizationId`; header de tenant → `400 invalid_request`; query estrita (allowlist case-sensitive, sem repetição) → `422 validacao` sem tocar o banco; id inválido/inexistente/de outra org → `404 not_found` uniforme; falha de leitura → `500 internal_error` genérico. Headers em todas as respostas: `Cache-Control: no-store, private`, `Pragma: no-cache`, `X-Content-Type-Options: nosniff` e `X-Request-Id`.

## 2. Lista — query e envelope

Query: `status`, `origem`, `vendedor` (UUID), `cidade`, `uf`, `sem_cidade=1`, `de`, `ate`, `pagina`, `por_pagina`. Ordem `numero desc`; teto de 200 linhas com `total` real (`count: "exact"`) e `limite: 200`; `vendedores` resolvidos por nome; `opcoes: { status, origens }`.

Resposta `data`:

```json
{
  "pedidos": [],
  "total": 0, "pagina": 1, "por_pagina": 50, "limite": 200,
  "fuso_horario": "America/Sao_Paulo",
  "vendedores": [{ "id": "uuid", "nome": "…" }],
  "opcoes": { "status": ["..."], "origens": ["..."] }
}
```

`meta.gerado_em` (ISO) acompanha a resposta.

## 3. Fuso horário da organização

- `data.fuso_horario` = `organizations.timezone` da organização da sessão, validado por `fusoValido` (`lib/tempo/fusos.ts`, pergunta ao `Intl`); a normalização está em `fusoOuPadrao`.
- Ausente, vazio, não-string ou código inválido (ex.: `Asuncion`, `America/Asunción`) → `America/Sao_Paulo`. Falha ao ler `organizations.timezone` também degrada para `America/Sao_Paulo` e **não** derruba a lista.
- `de`/`ate` (`YYYY-MM-DD`, validados como data civil) são aplicados em `created_at` pela janela do dia **nesse fuso** (`de` = início do dia local, `ate` exclusivo = início do dia seguinte local). Ex.: em `America/Manaus` (UTC−4), `2026-10-14` cobre `2026-10-14T04:00:00Z` até `2026-10-15T04:00:00Z`.
- A query continua sem aceitar fuso (`timezone`/`fuso` em query → `422 validacao`); o cliente do console não escolhe o fuso, só lê `data.fuso_horario`.
- `GET /commercial-orders/:id` não muda: não devolve `fuso_horario` e não tem filtro de período.
