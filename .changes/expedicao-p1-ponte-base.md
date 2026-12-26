---
impacto: capacidade_nova
secao: adicionado
titulo: Expedição P1: base da ponte MIT com RLS e credencial por organização cifrada (0398)
---

O Postgres do Nexus ganha as tabelas da ponte MIT da Expedição: `expedicao_conexoes` (uma company Fleetbase por organização, origem HTTP opcional por org para T2 e credencial por org cifrada no app com AES-256-GCM e AAD=`organization_id`), `expedicao_correspondencia` (mapa `nexus_id <-> fleetbase_id` por entidade, com `metadata` para número visível/rótulo, único nos dois sentidos, leitura pelo membro da org via RLS e escrita só service role), `expedicao_webhook_endpoints` (token opaco da rota só como SHA-256, segredo HMAC cifrado, um por org+modo), `expedicao_webhook_inbox` (idempotência `(organization_id, event_id)`, hash do corpo para conflito, estado de retry/dead-letter, sem PII) e `expedicao_outbox` (idempotência por `organization_id + idempotency_key`, payload mínimo, retry/dead-letter). Todas nascem com RLS ligada; anon/authenticated não acessam conexão/segredo/inbox/outbox. A cifra lê a chave do ambiente (`EXPEDICAO_CRED_AES_KEYS`/`EXPEDICAO_CRED_AES_KID`, opcional e fail-closed) e suporta rotação por `kid`.
