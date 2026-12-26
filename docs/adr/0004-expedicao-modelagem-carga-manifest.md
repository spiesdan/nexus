# ADR-002 (Expedição) — Modelagem: carga → Manifest + Order/Waypoint/Place, frota, provas e correspondência

**Data:** 26/12/2026 (UTC) · **Autor:** Backend · **Revisão requerida:** Tech Lead, Segurança e Produto (antes de qualquer migração/P6) · **Status:** **PROPOSTO** (insumo de P1; não autoriza migração nem dado real — dado real/migração seguem bloqueados até G2 PASS de Segurança no head exato + L1–L10/L11)
**Decisões que obedece:** A-02/D-21 (tenancy T1+T3, BFF única porta), A-04 (carga Nexus → `Manifest` + `Order`/`Waypoint`/`Place` por pedido; tabela de correspondência no BFF), A-05 (complementos Nexus), A-06/D-05 (Ledger/CashHandover × fechamento Nexus, mapa financeiro só no P2), D-23 (APIs antigas read-only/fallback).
**Documentos base (Shared/nexus-expedicao/):** `decisoes/ADR-001-expedicao-base-fleetbase.md` · `arquitetura-expedicao-fleetbase-base.md` §3 (autoridade de dados) · `matriz-rastreabilidade-expedicao.md` (R-01..R-23, B-01..B-12, V-01..V-06) · `handoffs/P1-backend.md`.
**Schema de origem (CONFIRMADO no `supabase/baseline.sql`):** `shipments`, `shipment_orders`, `shipment_destinations`, `shipment_destination_google_checks`, `shipment_route_versions`, `shipment_proofs`, `shipment_positions`, `shipment_closings`, `shipment_notices`, `fleet_vehicles`, `fleet_drivers`, `fleet_driver_aliases`, `offline_devices`, `motorista_app_credentials`, `commercial_orders`, `contacts`, `organizations`, `user_organizations`, `api_audit_log`.

> **Marcação:** `CONFIRMADO` = lido no código/schema do Nexus neste repo; `INFERIDO` = proposta de mapeamento que precisa ser validada contra o schema real do submódulo Fleetbase fixado por commit (P2/P6). Nenhuma regra de negócio nova é criada aqui.

---

## 1. Contexto e decisão em uma página

A base operacional da nova Expedição é o Fleetbase/Fleet-Ops (zona AGPL). O Nexus MIT continua dono do comercial/fiscal, identidade/RLS/SSO, checagem Google, fechamento/conciliação/romaneio, avisos WhatsApp, auditoria/LGPD e da **ponte BFF**. A decisão A-04 fixa:

- **`shipments` → `Manifest`**: uma carga do Nexus vira um manifesto (rota/carga) na base, preservando número visível, estado e histórico multi-parada.
- **`shipment_orders` → `ManifestStop` + `Order`/`Waypoint`/`Place`**: cada pedido embarcado vira parada/parada de manifesto e pedido operacional com waypoint/place.
- **Correspondência no BFF**: o mapa `nexus_id ↔ fleetbase_id` vive no Postgres do Nexus (`expedicao_correspondencia`, migration 0398), com `organization_id`, RLS e unicidade nos dois sentidos.
- **Sem cópia editável dos dois lados**: cada entidade tem um dono (tabela de autoridade §2); o outro lado guarda referência/espelho somente leitura.

O que **não** é decidido aqui: o mapeamento linha a linha do Ledger/CashHandover × fechamento Nexus (A-06, P2 com Financeiro), a forma final do gate fail-closed (C-08, P1 com Segurança) e o roteiro de migração/redirects (P6/G7).

---

## 2. Autoridade única por entidade

| Entidade | Fonte de verdade | No outro lado | Regra de sincronização |
|---|---|---|---|
| Organização/tenant, usuários, papéis Nexus, sessão/SSO | **Nexus** (Supabase Auth/RLS) | `Company`, `User`, `CompanyUser`, `Role`/`Policy` | BFF provisiona/mapela; papel Nexus rebaixado invalida sessão curta; admin de tenant nunca é admin de sistema da zona |
| Pedido comercial, itens, preço, fiscal | **Nexus** (`commercial_orders`) | `Order`/`Payload`/`Entity` operacional | Base recebe snapshot operacional via BFF; preço/item/fiscal nunca são editados na base; status base→Nexus atualiza o pedido comercial de forma idempotente |
| Clientes/contatos/endereços comerciais | **Nexus** (`contacts`) | `Place`/`Customer` | Snapshot do endereço no momento da carga; mudança posterior de cadastro não reescreve a carga planejada |
| Carga/rota/manifesto/paradas/orquestração/despacho | **Base** (`Manifest`/`ManifestStop`/`ManifestEvent`/`Order`) | Correspondência + timeline/auditoria no Nexus | Base é o registro operacional; `shipments` antigo fica read-only/fallback até P7 (D-23) |
| Frota operacional (veículo/motorista/equipe) | **Base** (`Vehicle`, `Driver`, `Fleet`) | `fleet_*` legado no Nexus | Base é o cadastro operacional; migração mapeia 1:1 via correspondência; `ndm_` segue no BFF no P1 |
| Checagem Google Maps do dono | **Nexus** (`shipment_destination_google_checks`) | Vinculada ao `Place`/`Waypoint` da base | Complemento; gate fail-closed antes de publicar/despachar (422/CAS/evidência) |
| Comprovação (POD) e arquivos | **Base** (`Proof`) + storage privado | Referência/auditoria no Nexus | Arquivo em bucket privado; URL assinada curta/proxy BFF; hash/tamanho conferidos na migração |
| Posições/live map/timeline operacional | **Base** (`Position`, `ManifestEvent`) | Espelho/referência para timeline/auditoria Nexus | Evento base→BFF idempotente; retenção LGPD (posição 90 dias após conclusão) |
| Fechamento/caixa/conciliação/romaneio PDF | **Nexus** (complemento) até paridade medida | Mapa para `Ledger`/`CashHandover` no P2 | Fechar ≠ dar baixa; conciliação separada (`manager`); uma única autoridade por lançamento (A-06) |
| Avisos WhatsApp “saiu para entrega” | **Nexus** (WAHA/fila `shipment_notices`) | Disparado pelo evento de 1ª publicação | Só 1ª publicação; idempotente por `(shipment_id, order_id)`; sem duplicar com notificações da base |
| Auditoria/LGPD/retenção do que fica no Nexus | **Nexus** (`api_audit_log`) | Auditoria própria da base | Eventos base→BFF entram na inbox e geram trilha com ator/org/rota/recurso/resultado |

---

## 3. Mapeamento detalhado (Nexus → base)

### 3.1 Tenant, identidade e papéis

| Nexus (CONFIRMADO) | Base (destino) | Correspondência `entidade` | Preservação/observação |
|---|---|---|---|
| `organizations.id` | `companies.id` (`company_uuid`) | `organizacao` | Também 1:1 em `expedicao_conexoes (organization_id unique, company_uuid unique)`; `company_uuid` sempre derivado da org da sessão, nunca do body |
| `auth.users.id` / `user_organizations.user_id` | `users.id` / `company_users` | `usuario` | Provisionamento pelo BFF; sem signup/onboard/join público (C-02/C-06) |
| `user_organizations.role` (`viewer`,`agent`,`vendedor`,`manager`,`admin`,`motorista`) | `Role`/`Policy` da company | `papel` | Mapa fixo: `viewer` leitura; `agent`/`vendedor` operação/despacho; `manager` fechamento/config/exclusão; `motorista` token estreito via BFF (`ndm_`); `admin` de tenant nunca é admin de sistema (INFERIDO quanto ao nome exato das roles/policies na base) |
| `motorista_app_credentials.token_hash` (`ndm_`), `offline_devices` | `drivers` + token curto estreito obtido pelo BFF | `motorista` | P1 mantém `ndm_` no BFF; token da base nunca vai ao aparelho; credencial expirada/revogada em 30 dias (LGPD) |

### 3.2 Carga → `Manifest` e histórico de versões

| Nexus (CONFIRMADO) | Base (destino) | Correspondência `entidade` | Preservação/observação |
|---|---|---|---|
| `shipments.id` | `manifests.id` | `carga` | Chave estável; deep links antigos resolvem via correspondência (R-20/V-05) |
| `shipments.numero` (sequencial por org, `check > 0`) | Referência/número visível do `Manifest` | `carga` | **Número antigo nunca colide nem muda** (R-01). O número Nexus é a autoridade na transição; o script P6 precisa gravá-lo no campo de referência do `Manifest` (INFERIDO: validar nome do campo no schema real; se não houver campo adequado, usar `expedicao_correspondencia` + projeção BFF, sem inventar coluna AGPL) |
| `shipments.status` (`montando`,`em_rota`,`concluida`,`cancelada`) | Lifecycle `draft→published→active→in_progress→completed/cancelled` | `carga` | Mapa proposto (INFERIDO, validar em P2): `montando`→`draft` (planejado, ainda não publicado); `em_rota`→`active`/`in_progress`; `concluida`→`completed`; `cancelada`→`cancelled`. **Publicar ≠ ter carga**: `published` é estado próprio do manifesto (R-10) |
| `shipments.placa`, `veiculo_tipo`, `motorista_nome` (legado) | `driver_uuid`/`vehicle_uuid` do `Manifest` | `veiculo`/`motorista` | Legado sem ID de frota continua legível; migração resolve por placa/alias quando possível e registra pendência quando não |
| `shipments.created_by`, `created_at`, `updated_at` | Ator/timestamps do `Manifest`/eventos | — | Auditoria Nexus permanece em `api_audit_log` |
| `shipment_route_versions` (`versao`, `algoritmo`, `veiculos`, `distancia_m`, `duracao_s`, `ativa`, `criado_por`, `criado_em`) | Revisão do `Manifest` + `ManifestEvent`/`Route` | `carga` (versão) | **Histórico multi-parada preservado**: cada versão vira evento/revisão imutável; `ativa` marca a versão aplicada; versão antiga nunca sobrescreve a nova (R-09/R-10). `rota_versao_confirmada` (CAS do motorista) permanece regra Nexus/BFF até paridade comprovada |
| `shipment_destination_google_checks` (`status`, `versao`, `evidencia_path/sha256`, `justificativa_excecao`, `checked_at/by`) | Não copia para a base | `destino` | Complemento Nexus; gate fail-closed lê a versão atual e devolve 422 por pendência (C-08) |

### 3.3 Pedidos/paradas e destinos/places

| Nexus (CONFIRMADO) | Base (destino) | Correspondência `entidade` | Preservação/observação |
|---|---|---|---|
| `commercial_orders.id` | `orders.id` | `pedido_comercial` | Pedido comercial é autoridade de preço/item/fiscal; base recebe `Order` operacional |
| `shipment_orders.id` (`shipment_id`, `order_id`, `sequencia`, `status`) | `manifest_stops.id` + vínculo `Order`/`Waypoint` | `carga`/`destino`/`pedido_comercial` | **Sequência de entrega** (`sequencia > 0`) preservada na ordem/posição da parada; status `na_carga`/`em_rota`/`entregue`/`devolvido` mapeado para estado da parada/Order (INFERIDO: validar enums reais); `em_atendimento_em`/`por` preservados como timestamp/ator da chegada; **um pedido por carga** (unique `order_id`) mantido como invariante de negócio no BFF/base |
| `shipment_orders.veiculo_id`, `janela_inicio/fim`, colunas de snapshot | Campos correspondentes da parada/Order | — | INFERIDO: validar campo a campo no schema real do submódulo; nenhuma janela/restrição pode ser perdida |
| `shipment_destinations.id` (`contact_id`, `chave`, endereço snapshot, `latitude/longitude`, `geo_status`, `geo_fonte`, `geo_precisao_m`, `geo_em`) | `places.id` + `waypoints.id` | `destino` | **Snapshot do endereço não se reescreve** (regra Nexus 0387): `chave` estável `<contact_id|avulso:nome>::<endereço>` permanece como identidade; geocodificação base pode atualizar coordenadas apenas onde a regra Nexus permitir (pino manual/“é aqui” preservado) |
| `shipment_destinations_recoveries` (recuperações de entrada) | `ManifestEvent`/histórico de waypoint | `destino` | Histórico de entrada confirmada não se perde: vira evento/referência; INFERIDO o formato exato |
| `contacts` / endereço comercial | `Place`/`Customer` | (via `destino`/`pedido_comercial`) | Cadastro mestre continua Nexus; base recebe snapshot |

### 3.4 Comprovação, posições, fechamento e avisos

| Nexus (CONFIRMADO) | Base (destino) | Correspondência `entidade` | Preservação/observação |
|---|---|---|---|
| `shipment_proofs.id` (`shipment_id`, `order_id`, `storage_path`, `observacao`, `created_by`, `created_at`), unique por `order_id`, bucket `delivery-proofs` | `proofs.id` + arquivo no storage privado | `comprovante` | Um comprovante por pedido (reentrega substitui, histórico em auditoria); bucket privado obrigatório (C-04); migração copia arquivo e confere SHA-256/tamanho; EXIF removido quando aplicável (L7) |
| `shipment_positions.id` (`shipment_id`, `latitude`, `longitude`, `precisao_m`, `em`, `por`) | `positions.id` | `posicao` | Posição só em carga em rota; teto/limites da base; retenção **90 dias após a conclusão** (N1/L5) — dado vencido **não migra** |
| `shipment_closings.id` (`linhas`, `entradas/saidas/liquido/esperado/diferenca_cents`, conferente, observação), unique por `shipment_id` | Complemento Nexus + mapa para `Ledger`/`CashHandover` no P2 | `fechamento` | **Mapa financeiro fica para o P2 com Financeiro** (A-06): fechar ≠ dar baixa; conciliação separada (`manager`); nenhum lançamento duplicado nos dois lados; valores em `_cents` |
| `shipment_notices.id` (`shipment_id`, `order_id`, `status`, `attempts`, `message_id`, `sent_at`), unique `(shipment_id, order_id)` | Complemento Nexus (fila WAHA) | (não copia) | Aviso só na **1ª publicação** (D-04/R-11); evento base `manifest.published` idempotente dispara a fila Nexus uma vez; republicação não reenvia |
| `fleet_vehicles.id` (`placa`, `veiculo_tipo`, `capacidade_kg/m3`) | `vehicles.id` | `veiculo` | Placa normalizada (Mercos/antiga) preservada; capacidade/restrições levadas para o veículo base |
| `fleet_drivers.id` (`user_id`, `nome`, `telefone`, `capacidade_jornada_min`, `disponibilidade`, `restricoes`) | `drivers.id` | `motorista` | Telefone/dados pessoais: mínimo necessário, mascarado em log; retenção LGPD |
| `fleet_driver_aliases` | Aliases do `Driver`/referência de correspondência | `motorista` | Aliases antigos continuam resolvendo para o mesmo motorista |
| `api_audit_log` | Eventos da base entram na inbox/timeline Nexus | — | Auditoria Nexus permanece autoridade para ações no que fica no Nexus; eventos base→BFF idempotentes por `(organization_id, event.id)` |

### 3.5 Eventos base→BFF (contrato mínimo C-05)

| Evento (base) | Efeito esperado no Nexus (P2, idempotente) | Observação |
|---|---|---|
| `manifest.published` | auditoria + timeline; **1ª publicação** enfileira aviso WhatsApp (D-04) | Republicação não reenvia; idempotência pela inbox |
| `manifest.activated` / `manifest.stop_completed` / `manifest.completed` / `manifest.cancelled` | atualizar estado/timeline; concluir inicia contagem de retenção de posições (90 dias) | `stop_completed` com proof/entrega atualiza pedido comercial |
| `order.*` | atualizar status operacional/timeline; entrega/devolução atualiza `commercial_orders` (R-04) | Preço/item/fiscal nunca vêm da base |
| `proof.captured` | referência do comprovante + auditoria | Arquivo lido via storage privado/proxy BFF |
| `position.*` | espelho/referência de posição (retenção 90 dias) | Sem PII além do necessário; payload mínimo |
| `driver.*`, `vehicle.*`, `vehicle.paper.alert`, `inspection.*`, `issue.*`, `work_order.*` | reflexo somente leitura/notificação interna; ondas P4 conforme L10 | Módulos P4 desligados por padrão até decisão de negócio + adendo LGPD |

Contrato de segurança do ingress: rota dedicada por org (`POST /api/v1/expedicao/webhooks/fleetbase/:rota`, com o token opaco da rota no segmento `:rota`), sem cookie/sessão, HMAC `X-Fleetbase-Signature: t=<unix>,v1=<hex hmac_sha256(t.body)>` com segredo cifrado por org, janela ≤300 s, sem fallback para `Signature` legado, corpo bruto, idempotência `(organization_id, event.id)` com detecção de mesmo id/corpo diferente, org resolvida pela rota (nunca pelo `company_uuid` do payload) (C-05).

---

## 4. Estratégia de migração (P6) e rollback

1. **Pré-requisitos:** G2 PASS de Segurança no head exato + L1–L10/L11; staging sintético isolado; cópia seca do banco de origem; inventário de PII; backup verificado.
2. **Ordem de carga (por org, em transação controlada):** `organizacao`/conexão → usuários/papéis → veículos/motoristas → places/endereços → manifests (cargas) → orders/stops/waypoints → comprovantes (arquivos + hash) → posições elegíveis → fechamento (complemento) → correspondência completa. A correspondência é gravada à medida que cada objeto nasce na base (idempotente por `(org, entidade, nexus_id)` e `(org, entidade, fleetbase_id)`).
3. **Não migram dados vencidos (L5/L11):** posições com mais de 90 dias após a conclusão da carga, credenciais expiradas há mais de 30 dias, idempotência/fila vencida (>7 dias), IP com mais de 90 dias; emitir certificado de expurgo (L11) e registrar no relatório de reconciliação.
4. **Reconciliação obrigatória:** contagens e checksums por entidade (carga/parada/order/destino/veículo/motorista/prova/posição/fechamento), amostras assinadas, zero perda de número/estado/histórico de carga aberta/prova; divergências tratadas e registradas (V-02/V-03).
5. **Deep links e URLs:** correspondência resolve `shipment`/destino antigos para `manifest`/parada novos; redirects/`?aba=` preservados (V-05/R-20).
6. **Cutover/rollback:** APIs antigas e `services/rota` ficam read-only/fallback até P7 (D-23); congelamento de escrita no corte; rollback operacional documentado e ensaiado (volta à aba antiga sem corromper dados migrados); expurgo das cópias antigas após janela de rollback definida por Jurídico (L11).
7. **Idempotência e outbox:** toda escrita BFF→base leva `Idempotency-Key`/`nexus_order_id` (`expedicao_outbox` unique por org+chave); retry não duplica Order/Manifest; efeitos colaterais (pedido comercial, aviso WhatsApp) na mesma transação/outbox idempotente.

---

## 5. Riscos, decisões abertas e o que NÃO está medido

| Item | Status | Quem fecha |
|---|---|---|
| Nomes exatos de campos/enums do Fleetbase para `Manifest`/`ManifestStop`/`Order`/`Waypoint`/`Place`/`Proof`/`Position`/`Role`/`Policy` | **INFERIDO** — validar contra o commit fixado do submódulo em P2 | Backend + Tech Lead |
| Campo do `Manifest` que preserva o número visível da carga na base | **INFERIDO** — proposta: campo de referência do Manifest; se ausente, projeção via correspondência/BFF (sem coluna inventada) | Tech Lead + Backend |
| Mapa exato `shipments.status` → lifecycle do Manifest (`published` como estado próprio) | **INFERIDO** — confirmar em P2 com os testes de lifecycle | Backend + QA |
| Mapa `Ledger`/`CashHandover` × fechamento Nexus (quais linhas/totais ficam no complemento) | **ABERTO** — decisão de P2 com Financeiro (A-06) | Financeiro + Backend + CTO |
| Forma do gate fail-closed (extensão/hook na zona × orquestração BFF) e prova negativa C-08 | **ABERTO** — P1 com Segurança/QA | Backend + Segurança + QA |
| Migração de `shipment_orders` além das colunas listadas (janelas, snapshot, colunas adicionadas em migrations recentes) | **NÃO MEDIDO** — inventariar coluna a coluna no P6 | Backend + QA |
| Volume/desempenho da migração e sizing da zona | **NÃO MEDIDO** — medir em staging sintético (V-08/G1) | DevOps + QA |
| Retenção/expurgo no MySQL da zona e storage para migrados | **NÃO MEDIDO** — implementação L5 na zona (P1/P2) | Backend + DevOps + Jurídico |

**Envelope:** status = ADR-002 proposto em P1 (documento; sem código de produção, sem migração, sem dado real); decisão = carga→Manifest + Order/Waypoint/Place, correspondência no BFF (0398) e autoridade única por entidade; evidência = schema Nexus confirmado no `supabase/baseline.sql` + ADR-001/arquitetura/matriz; riscos = mapeamentos INFERIDO de campo/enum/lifecycle e número visível a validar no schema real do submódulo, financial mapping aberto para P2; não_medido = schema Fleetbase linha a linha, volume/sizing, migração seca; próximo_passo = Tech Lead/Segurança/Produto revisarem e o Backend validar os campos INFERIDO no commit fixado antes de qualquer P2/P6.
