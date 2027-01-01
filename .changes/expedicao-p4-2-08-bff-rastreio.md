---
impacto: nada_mudou
secao: adicionado
titulo: BFF de rastreio P4.2-08 — Live Operations no console e tracking público com HMAC
---

Adiciona o BFF de rastreio para o contrato `p4208-v1` (zona P4.2-08, `d076d01b`, atrás da flag `p4_2_08_rastreio=false` default): 6 rotas de console sob `/api/v1/expedicao/rastreio` (`live`, `live/:pedido/posicoes`, `pedidos/:pedido/links`, `links`, `links/:id`, `auditoria`) com sessão de console (`viewer` lê, `manager` escreve, `agent`/`viewer` 403 `forbidden_role`), tenant só da sessão, query/corpo estritos, envelope `{data,meta?}`/`{error,codigo,erros?}` flat, `no-store, private` + `nosniff` + 503 fail-closed. As páginas públicas existentes (`GET /public/tracking/:numero`, `POST .../verify`) passam a chamar a zona com HMAC `X-Expedicao-P4208` + `ip_hmac` (nunca IP cru), revalidam a allowlist pública §4.2, aceitam o form sem JS (`POST /public/tracking/:numero`, urlencoded, 303 de volta ao GET) e gravam `comprovante_pin` em cookie HttpOnly e só usam o legado Supabase com a organização desligada na zona (nunca após 404 uniforme com flag ligada; 429/503 propagam). Sem migration, sem flag nova, sem UI e sem mudança para instalações que não ligam a flag.

Correções do gate (Segurança/RQA): rate do GET do tracking em ponto único no handler (sem marcador/header de confiança; proxy cobre `/public/...` com extensão via matcher `/public/:path*`) e trava de flag do legado fail-closed (`carregarConexaoOrgParaFlag`: ausente/inativa → desligado; erro DB/decifra → 503 sem legado); token legado fora do charset da zona cai no legado com a trava.
