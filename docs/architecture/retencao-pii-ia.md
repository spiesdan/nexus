# Retenção de PII e derivados de IA (Plano 04 / P-1)

Fonte de prazos e pisos: `lib/retencao/politica.ts`. Cron: `GET/POST /api/v1/cron/data-retention`.
Esta política segue a spec §9.1 do Plano 04 (G-SEG1) e **não altera** prazos legais existentes
(`api_audit_log` 1825 dias / piso 90; fila 90 / piso 7; espelho da agenda 90 / piso 7; captação 365 / piso 30).

| Artefato | Dono | Quem lê (papel) | Lugar | Prazo | Exclusão |
|---|---|---|---|---|---|
| `messages.media_derived_text` | Organização (tenant) | Papéis já autorizados pela RLS/UI de mensagens (sem ampliar) | `public.messages` | Ciclo de vida do contato/registro | Redação imediata na anonimização LGPD do contato (B-2, trigger `0392`); cascade delete do contato |
| `lead_checkpoints` (`rolling_summary`, `commitments`, `objections`, `next_action`, `declaracao`) | Organização | Papéis já autorizados pela RLS/UI de leads | `public.lead_checkpoints` | Ciclo de vida do contato | Redação na anonimização (B-2); preserva linha/seq/created_at/job_id |
| `lead_notes` (`headline`, `body`, `embedding`) | Organização | Papéis já autorizados pela RLS/UI | `public.lead_notes` | Ciclo de vida do contato | Redação de texto + `embedding=null` na anonimização (B-2) |
| `contact_field_proposals` | Organização | Papéis já autorizados pela RLS/UI | `public.contact_field_proposals` | Ciclo de vida do contato | Apagadas pelo trigger existente `trg_contacts_anonimizado_limpa_propostas` (0123); o UPDATE da 0392 fica como defesa em profundidade |
| `flywheel_distiller_proposals` | Organização | Papéis já autorizados pela RLS/UI | `public.flywheel_distiller_proposals` | 180 dias (`proposed_at`) para linhas sem vínculo; redação na anonimização (B-2) | Redação de `content`/`evidence`/`target` pelo trigger B-2 quando ligado ao contato; poda do cron em lotes por idade >180d |
| `flywheel_judge_verdicts` | Organização | Papéis já autorizados pela RLS/UI | `public.flywheel_judge_verdicts` | 180 dias (`judged_at`); proveniência redigida na anonimização (B-2) | `provenance={}` pelo trigger B-2; poda do cron em lotes por idade >180d |
| `knowledge_searches` | Organização | Papéis já autorizados pela RLS existente (manager+ na UI de evolução) | `public.knowledge_searches` | 180 dias (`created_at`) | Poda do cron em lotes por idade >180d; guarda apenas `query_hash` + `metadata` whitelist (nunca texto da pergunta) |
| `idempotency_keys` | Organização | Rota/helper de idempotência (tenant) | `public.idempotency_keys` | 24h (`expires_at` do helper) | Poda do cron em lotes por `expires_at < now()`; `response_body` nunca vai para log |
| `agent_step_approvals` | Organização / operação da plataforma | `manager+` da organização somente via API `GET /api/v1/ai/approvals` (service role + `requireRole`; sem policy/grant para authenticated/anon) | `public.agent_step_approvals` | Pendente expira em **24h**; linha resumida (args já apagados) fica **30 dias** | Pendente vencido é marcado `expired` (args `{}`) pelo cron; linha >30 dias (`requested_at`) é podada; args apagados em reject/expire/execução e na anonimização LGPD (B-2). A decisão permanece em `api_audit_log` pela política de auditoria |
| `api_audit_log` | Organização / obrigação legal L-10 | Admin/auditoria existente (sem ampliar) | `public.api_audit_log` | **1825 dias / piso 90** (inalterado; regra L-10) | RPC `fn_expurgar_auditoria_vencida` existente. Linhas novas de tool/approval nascem com `args` redigidos (B-1/B-7); linhas antigas são risco residual — **não há redação retroativa** |
| Logs de aplicação | Infraestrutura/instalação | Operador/coletor (stdout) | Não persistidos pelo produto | — | Nunca PII/segredo (P-3); logger redige segredos e Sentry `beforeSend` higieniza como camada extra |

## Decisões de implementação

- **Prazos novos:** `AI_TELEMETRY_RETENTION_DAYS` default **180** (piso **30**) e
  `AGENT_APPROVALS_RETENTION_DAYS` default **30** (piso **30**), interpretados por
  `interpretarRetencao` (valor inválido cai no default com aviso; abaixo do piso eleva com aviso;
  nunca derruba o boot). `PRAZO_APROVACAO_PENDENTE_HORAS = 24`.
- **Piso próprio de 30 dias:** abaixo disso a janela de investigação de incidentes e a leitura
  operacional de recall/flywheel somem; 30 dias é o piso mínimo que cobre um ciclo mensal de
  investigação sem manter PII/telemetria indefinidamente.
- **Onde a poda roda:** em `admin client` no cron `data-retention`, em lotes de 1000 com teto
  de 20 lotes por invocação (mesmo laço de lotes das podas existentes). Como não há função SQL
  onde embutir o piso, o piso mora em `lib/retencao/politica.ts` e as três isenções estão
  declaradas no gate `tests/unit/retencao-todo-piso-tem-dono.test.ts`.
- **Decisão de escopo cross-tenant documentada:** a varredura é **global por idade** e não tem
  seletor de organização — é poda de retenção da instalação, não apagador dirigido a tenant
  (mesmo modelo da poda de captação). Nenhuma linha é escolhida por conteúdo/PII ou por
  organização; o corte é exclusivamente pela coluna de idade do artefato.
- **`agent_step_approvals`:** o cron primeiro expira pendentes vencidos (`expires_at < agora` →
  `status='expired'`, `decided_at=agora`, `args='{}'`), sem executar nada; depois poda linhas com
  `requested_at` além de 30 dias. A anonimização LGPD (B-2, `0393`) também zera `args` e expira
  pendentes ligados ao contato.
- **P-4 continua aberto:** nenhum PR deste plano envia PII/dados de derivados de IA a provedor
  externo; a retenção acima remove os artefatos locais conforme os prazos.
