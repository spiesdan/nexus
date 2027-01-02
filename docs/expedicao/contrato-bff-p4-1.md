# Contrato BFF P4.1 — 7 complementos Nexus no console tematizado

**Versão:** `p4.1.2` (`CONTRATO_P4_1_VERSAO` em `lib/expedicao-bff/contrato-p4-1.ts`) · **Data:** 31/12/2026 · **p4.1.2:** envelopes aditivos da F2 (`publicacaoCargaP4_1Schema`, `paradaEnderecoP4_1Schema`, `enderecosCargaP4_1Schema`, `conciliacaoP4_1Schema`) e rotas dos complementos restantes (seção 8).
**Escopo:** contrato lógico console → BFF Nexus → zona (`/api/v1/expedicao-bff/**` proposto) para os **7 complementos** de P4.1. **AD-P4.1-01 ("Checagem Google de cargas") está REVOGADO** (decisão do dono 31/12/2026 00:13 — sem fluxo de conferência no navegador, sem gate 422/CAS de Google check, sem `google-checks`/relatório por carga).

**Fontes:** adendo Design/UX `gates/p4-1-adendo-design-ux-complementos-20261231.md` (AD-P4.1-02..08); decisão do dono `gates/p4-1-decisao-dono-sem-checagem-google-20261231.md`; régua Segurança `gates/regua-seguranca-google-apis-chave-dono-20261231.md`; critérios QA/RQA P4.1; contrato P1 (`CON-05/06/07/09/13/15`).

---

## 1. Regras de fronteira

- A UI fala **somente** com o BFF Nexus na mesma origem; nunca chama Google, zona ou API base direto, e nunca recebe chave/segredo.
- O BFF resolve tenant/organização pela sessão (nunca de body/query/header); **404 uniforme** (`not_found`) para recurso inexistente ou de outra org; **403** (`forbidden_role`) explica o papel sem nome interno de permissão.
- **Toda resposta P4.1 leva `Cache-Control: no-store`** (`CACHE_CONTROL_P4_1`). Sucesso no envelope `{ data, meta? }`; erro em `{ error: { code, message, details? } }`.
- Mutações exigem CSRF/Origin e `Idempotency-Key` estável; a UI não pinta sucesso antes do 2xx e relê do servidor após a mutação.
- Nenhuma regra é recalculada no cliente (soma/diferença/contagem/status/precisão/confiança/limite/CAS/primeira publicação vêm do servidor).
- URLs/caminhos same-origin (`mapa_url`, `documento_fiscal_url`, `pedido_url`, `romaneio_url`, `fechamento_url`, `detalhe_url`) recusam `//host`, URL absoluta, barra invertida (`/\host`) e caracteres de controle (hardening O1).

## 2. Papéis por ação (`PAPEL_MINIMO_POR_ACAO`)

| Ação | Papel mínimo |
|---|---|
| `ler` | `viewer` |
| `separar`, `reconferir`, `publicar` | `agent` |
| `gravar_fechamento`, `conciliar`, `gerar_pdf` | `manager` |

`motorista` não acessa o console. O servidor decide (fail-closed); a UI apenas esconde/desabilita a ação sem papel.

## 3. Erros e status (`ERRO_POR_STATUS_P4_1`)

| Status | `code` canônico | Quando |
|---|---|---|
| 403 | `forbidden_role` | papel insuficiente (a UI explica o que o papel pode e a quem pedir) |
| 404 | `not_found` | inexistente ou de outra org — corpo/texto idênticos (nunca 403 que prove existência) |
| 409 | `state_conflict` | carga/versão mudou (CAS) — recarregar antes de reaplicar |
| 422 | `validation_failed` / `gate_publicacao` | campo inválido ou pendências do gate de publicação |

**Gate de publicação (`gate_publicacao`):** regras permitidas são somente `equipe`, `separacao`, `versao`, `selecao_limite`. **Não existe regra de "checagem Google"**; o 422 de publicação nunca lista Google check.

## 4. Complementos e envelopes (`lib/expedicao-bff/contrato-p4-1.ts`)

| Complemento | Schema | Resumo do envelope |
|---|---|---|
| AD-P4.1-02 seleção/limite 200 | `selecaoPedidosSchema` | `{ selecionados, limite: 200 }`; `selecionados <= 200`; a UI exibe “{N} de 200 selecionados” |
| AD-P4.1-03 separação/doca | `painelSeparacaoSchema`, `itemSeparacaoSchema`, `gatePublicacaoP4_1Schema` | `{ total, conferidos, a_separar, itens[] }` com `status: separado \| a_separar`, `reconferir`, `motivo`, `total_cents`; pendência de publicação por regra do gate |
| AD-P4.1-04 aviso WhatsApp 1ª publicação | `avisoWhatsappSchema` | `{ primeira_publicacao, estado: na_fila \| enviado \| falhou, motivo }`; só a 1ª publicação promete aviso; sem PII/telefone |
| AD-P4.1-05 endereço/CNEFE/“é aqui” + mapa | `enderecoP4_1Schema`, `mapaP4_1Schema`, `resultadoGoogleP4_1Schema` | `{ endereco, latitude, longitude, fonte, precisao, mapa, entrada_confirmada_em, entrada_confirmada_por, recuperacao }`; precisão explícita (`porta`, `pino_rua`, `pino_bairro`, `pino_cidade`, `pino_aproximado`, `pino_confirmado`); coordenação ausente → `Sem posição recebida` na UI |
| AD-P4.1-06 pedido comercial/fiscal | `pedidoComercialFiscalSchema` | `{ numero, itens[], total_cents, moeda: BRL, condicao_pagamento, situacao_fiscal, documento_fiscal_url, pedido_url, reconferir }`; somente leitura; URLs de documento/pedido são caminho same-origin do BFF (`/...`) |
| AD-P4.1-07 fechamento/conciliação/romaneio | `fechamentoP4_1Schema`, `linhasDoCaixaSchema`, `totaisFechamentoSchema` | 8 linhas do caixa em `_cents`; `totais` calculados no servidor (`total_liquido_entregue_ao_caixa_cents`, `diferenca_cents`, `situacao: bateu \| sobra \| falta`); conferência por pedido; `pdfs.romaneio_url`/`fechamento_url` por rota autenticada same-origin; diferença ≠ 0 é aviso, não bloqueia |
| AD-P4.1-08 auditoria/timeline | `eventoP4_1Schema` | `{ id, tipo, rotulo, em, ator, resumo_antes, resumo_depois, motivo, detalhe_url }`; rótulo humano; evento desconhecido = “Evento registrado” |

O envelope agregado do detalhe está em `complementosP4_1Schema` (todas as seções acima + `timeline`).

## 5. Google server-side e fallback (AD-P4.1-05)

- Operações Google permitidas (`operacaoGoogleP4_1Schema`): `geocoding`, `places`, `distancia`, `mapa` — **somente no BFF/zona**.
- Chave: `EXPEDICAO_GOOGLE_MAPS_SERVER_KEY` (`CHAVE_GOOGLE_SERVIDOR_ENV`), do dono, exclusiva do servidor/BFF/zona, restrita por API/referrer/IP, billing/cota monitorados; **nunca** no bundle, DOM, `localStorage`/`sessionStorage`, cookie, URL, log ou resposta ao browser. Não reutiliza `GOOGLE_MAPS_API_KEY` (Prospecção) nem chaves browser.
- Mapa no browser: **Opção A** (padrão) — mapa/tiles/estático servido pelo BFF/zona via `mapa.mapa_url` same-origin (`/...`), sem chave no browser; **Opção C** — fallback OSM/OpenFreeMap. Opção B (Maps JS direto) só com decisão explícita e chave browser separada (fora deste contrato).
- **Sem chave/falha/timeout/cota:** resposta `degradado: true` com `provedor: osm | openfreemap`, `atribuicao` visível e `motivo_degradacao`; o mapa/tela **nunca fica branco**; a UI mostra fonte e precisão.
- O resultado Google é informação/leitura: **não bloqueia publicação** (sem gate 422/CAS de Google check). `CONFIG_GOOGLE_P4_1.semGateDePublicacao === true`.

## 6. Versionamento

- Mudar forma/campo obrigatório = subir `CONTRATO_P4_1_VERSAO` e atualizar este doc e `tests/unit/expedicao-p4-1-contrato.test.ts`.
- `lib/expedicao-bff/contrato-p4-1.ts` é o módulo puro (Zod, sem Next/env) reutilizável pelo BFF e pela zona; nenhum arquivo AGPL/fornecedor entra no repo MIT.

## 7. Rotas F1 implementadas (AD-P4.1-02 e AD-P4.1-03)

Todas exigem sessão de console (`autenticarConsole`: cookie opaco `nexus_session` ou sessão Supabase, com Origin/CSRF na mutação), respondem `Cache-Control: no-store`, resolvem tenant só da sessão, devolvem 404 uniforme (`not_found`) para carga/pedido inexistente ou de outra organização e não conhecem regra de checagem Google.

| Rota | Método | Papel mínimo | Resposta / corpo |
|---|---|---|---|
| `/api/v1/expedicao-bff/cargas/:id/selecao` | GET | `viewer` | `{ data: selecaoPedidos }` (`selecionados`, `limite: 200`) com a contagem da carga decidida pelo servidor; `422 validation_failed` se exceder 200 |
| `/api/v1/expedicao-bff/cargas/:id/separacao` | GET | `viewer` | `{ data: painelSeparacao }` (`total`, `conferidos`, `a_separar`, `itens[]` com `status separado\|a_separar`, `reconferir`, `motivo`, `total_cents`) |
| `/api/v1/expedicao-bff/cargas/:id/separacao` | POST | `agent` | Corpo estrito (union discriminada) + `Idempotency-Key` (8–200 chars): `{ acao: "separar", order_id }`, `{ acao: "separar_todos" }` ou `{ acao: "reconferir", order_id }`. Resposta `{ data: painelSeparacao, meta: { acao, afetados } }` relida do servidor |

- `separar`/`separar_todos` só com a carga em `montando`; carga já saiu → `409 state_conflict` (recarregar antes de reaplicar). `separar_todos` é idempotente (só marca `separado_em IS NULL`; segunda chamada devolve `afetados: 0` sem UPDATE). `reconferir` limpa `reconferir_em`/`reconferir_motivo` do item e é auditado como `shipment_order.reconferido`.
- `separar` individual audita `shipment_order.separado`; `separar_todos` audita um único `shipment.separacao_lote` (`{ marcados, total, ja_separados }`). `403 forbidden_role` para papel sem a ação; o corpo/query nunca carregam tenant (`400` se tentar header/query de tenant; campo extra no corpo → `422`).
- `selecao` usa o mesmo teto `LIMITE_SELECAO_PEDIDOS` (200) do domínio de montagem (`LIMITE_PEDIDOS_POR_CARGA`), sem migration nova: a fonte é `shipments`/`shipment_orders`/`commercial_orders` (0240/0297).
- Gate de publicação: `montarGatePublicacaoP4_1` (`lib/expedicao-bff/p4-1-separacao.ts`) gera uma pendência `separacao` por pedido ainda `a_separar` (recurso = `order_id`, para o link individual) e `selecao_limite` quando a seleção excede 200 — nunca `checagem_google`.

## 8. Rotas F2 implementadas (AD-P4.1-04..08 e publicação da carga)

Mesma borda da F1: `autenticarConsole` (cookie opaco `nexus_session` ou sessão Supabase; Origin/CSRF em mutação), tenant só da sessão, 404 uniforme, `Cache-Control: no-store` em toda resposta, sem regra de checagem Google. Mutações exigem `Idempotency-Key` (8–200 chars) e corpo JSON estrito (`Content-Type: application/json`, campo extra → 422).

| Rota | Método | Papel mínimo | Resposta / corpo |
|---|---|---|---|
| `/api/v1/expedicao-bff/cargas/:id/publicacao` | GET | `viewer` | `{ data: publicacaoCargaP4_1 }` — `status`, `versao`, `primeira_publicacao` (flag do servidor), `gate` (equipe + separação + seleção/limite 200; nunca Google) e `aviso_whatsapp` atual |
| `/api/v1/expedicao-bff/cargas/:id/publicar` | POST | `agent` | Corpo `{ versao }` estrito + `Idempotency-Key`; gate fail-closed (`422 gate_publicacao` com `pendencias`, `409 state_conflict` para versão/estado); CAS `status='montando'`; marca itens `em_rota`; audita `shipment.rota.iniciada`; dispara o aviso WhatsApp da 1ª publicação (best-effort) e devolve `{ data: publicacaoCargaP4_1, meta: { avisados } }` relido |
| `/api/v1/expedicao-bff/cargas/:id/aviso-whatsapp` | GET | `viewer` | `{ data: avisoWhatsapp \| null }` — agrega `shipment_notices` (`na_fila`, `enviado`, `falhou` com motivo), sem telefone/PII |
| `/api/v1/expedicao-bff/cargas/:id/enderecos` | GET | `viewer` | `{ data: enderecosCargaP4_1 }` — por parada/destino: endereço do snapshot (fallback cadastro), fonte/precisão/"é aqui", `mapa` same-origin (Opção A) e fallback OSM sem chave (`degradado: true` + atribuição visível). `order_ids` traz o UUID Nexus e, quando há correspondência `pedido_comercial`, também o `order_...` da zona para a UI filtrar pelo id que já possui. O `mapa` do envelope é o MESMO resultado (com cache TTL de 60 s / falha 30 s e geocoding cacheado 24 h / falha 5 min) que `/mapa` serve; provedor/degradado só dizem Google quando o Static Maps respondeu. Excesso >30/min por sessão/org → `429 rate_limited` com `Retry-After: 60` |
| `/api/v1/expedicao-bff/cargas/:id/mapa` | GET | `viewer` | Imagem same-origin do mapa (Google Static Maps só server-side com `EXPEDICAO_GOOGLE_MAPS_SERVER_KEY`; sem chave/falha → SVG OSM com atribuição, nunca branco; pinos pelo índice 1..N da parada em `/enderecos.itens` preservando lacunas; polyline da rota salva em `path=`/SVG; sem rota → imagem sem traço; cache TTL acima; excesso >30/min por sessão/org → `429 rate_limited`); `no-store`, `X-Content-Type-Options: nosniff`, `X-Mapa-Provedor`, `X-Mapa-Degradado` |
| `/api/v1/expedicao-bff/cargas/:id/fechamento` | GET | `viewer` | `{ data: fechamentoP4_1 }` — conferência por pedido, 8 linhas em `_cents`, totais/diferença do servidor, `conferido_em/por`, `conciliado_em/por` e `pdfs.romaneio_url`/`fechamento_url` same-origin |
| `/api/v1/expedicao-bff/cargas/:id/fechamento` | PUT | `manager` | Corpo estrito `{ linhas, conferidos[] (order_id), conferente_nome?, observacao? }` + `Idempotency-Key`; somas sempre do servidor; sem conferidos (mesmo em carga sem paradas) → `422 validation_failed` sem gravar; diferença ≠ 0 é aviso; audita `shipment.fechamento_salvo`; relê `fechamentoP4_1` |
| `/api/v1/expedicao-bff/cargas/:id/conciliar` | POST | `manager` | Corpo estrito `{ confirmacoes: [{ order_id, pago, valor_recebido_cents?, pago_em?, meio_pagamento?, observacao? }] }` + `Idempotency-Key`; lista vazia → `422 validation_failed`; exige carga `concluida` (senão `409 state_conflict`); baixa pedido a pedido só do confirmado (chave determinística) e devolve `{ data: conciliacaoP4_1 }`; audita `shipment.conciliado` somente quando há ao menos uma baixa efetiva (sem baixa não marca `conciliado_em`/`ja_conciliada`) |
| `/api/v1/expedicao-bff/cargas/:id/romaneio` | GET | `manager` | PDF do romaneio (inline, `no-store`, mesma marca do tenant, rota autenticada same-origin); audita `shipment.romaneio_gerado` |
| `/api/v1/expedicao-bff/cargas/:id/fechamento/pdf` | GET | `manager` | PDF do fechamento (inline, `no-store`); audita `shipment.fechamento_pdf_gerado` |
| `/api/v1/expedicao-bff/cargas/:id/timeline` | GET | `viewer` | `{ data: eventoP4_1[] }` — rótulos humanos (desconhecido = "Evento registrado"), ator resolvido quando disponível, sem payload cru/PII; inclui aviso WhatsApp enfileirado/enviado/falhou |
| `/api/v1/expedicao-bff/orders/:id/comercial-fiscal` | GET | `viewer` | `{ data: pedidoComercialFiscal }` — somente leitura; aceita o UUID do pedido Nexus **ou** o `order_...` da zona via `expedicao_correspondencia` (`entidade='pedido_comercial'`, escopado à org; ausente/outra org → 404 uniforme); `documento_fiscal_url`/`pedido_url` same-origin (`/app/pedidos/:nexusId`), `reconferir` do servidor |
| `/api/v1/expedicao-bff/orders/:id/documento-fiscal` | GET | `viewer` | DANFE em PDF derivado do XML no sidecar fiscal e repassado com `no-store`; aceita UUID Nexus ou `order_...` da zona via correspondência; pedido inexistente/de outra org → 404 uniforme; pedido existente sem nota/XML ou sem sidecar configurado → 422; sidecar inalcançável → 503 |

- Google: módulo `lib/expedicao-bff/p4-1-google.ts` é a única leitura de `EXPEDICAO_GOOGLE_MAPS_SERVER_KEY`; hosts fixos HTTPS (`maps.googleapis.com`), timeout de 4 s, sem redirect/log; a chave nunca aparece em resposta, SVG, headers ou erro. Sem chave/falha → fallback SVG OSM gerado pelo BFF (atribuição visível) e `mapa.mapa_url` continua same-origin. Custo/quota: geocoding e Static Maps têm cache TTL em memória (positivo/negativo), rate-limit 30/min por sessão/org em `/enderecos` e `/mapa`, e o Static Maps só aceita `image/png|jpeg|webp`.
- `:id` de carga nas rotas `/api/v1/expedicao-bff/cargas/:id/**` (F1 e F2) aceita o UUID Nexus **ou** o id da zona (`manifest_...`) resolvido por `expedicao_correspondencia` (`entidade='carga'`, `fleetbase_id` → `nexus_id`), sempre escopado à organização da sessão; ausente/outra org → 404 uniforme. O mesmo vale para `order_...` em `/orders/:id/comercial-fiscal` e `/documento-fiscal` (`entidade='pedido_comercial'`).
- `primeira_publicacao` (decisão do servidor) é `true` enquanto a carga nunca foi publicada (próxima publicação é a primeira) e `false` depois — o mesmo valor aparece em `publicacao` e em `aviso_whatsapp`, sem contradição; a publicação marca `em_rota` com CAS de `status` e `rota_versao` e compensa a carga se o UPDATE dos itens falhar.
- PII: `last_error` dos avisos e `motivo` da timeline passam por allowlist fechada de códigos conhecidos → frase humana; qualquer código/texto desconhecido vira a frase genérica fixa, sem eco (nada de código cru/inglês/PII); motivos de auditoria genéricos ainda passam por redação de telefone/e-mail/CPF/URL/token. A conciliação não interpola erro interno do serviço no motivo devolvido. O `/mapa` e o `mapa` de `/enderecos` usam os mesmos pontos rotulados — índice 1..N da parada em `/enderecos.itens`, preservando lacunas de paradas sem coordenada (parada 2 sem coord → pinos 1 e 3) — e a mesma chave de cache (inclui o rótulo e a geometria da rota); `/mapa` desenha a polyline de `shipments.rota_geojson.geometria` (`path=` no Static Maps server-side; `<path data-rota="1">` no SVG de fallback) e sem rota/geometria inválida sai sem traço (nunca 500); a `primeira_publicacao` só é `true` enquanto a carga nunca foi publicada.
- `documento-fiscal` usa `FISCAL_SIDECAR_URL` HTTPS (HTTP só fora de produção) e timeout de 30 s; pedido existente sem nota/XML ou sem sidecar configurado → 422; sidecar inalcançável → 503; a mensagem do sidecar nunca ecoa o segredo.
- `documento-fiscal` usa o mesmo contrato de resposta do DANFE legado (`/api/v1/invoices/:id/danfe`), porém autenticado pela sessão do console e com lookup escopado à organização (inclusive via `invoice_orders`).
- `e2e`/UI/F2 do console (Ember) consomem estas rotas pelo contrato acima; rota/forma nova = subir `CONTRATO_P4_1_VERSAO`.
