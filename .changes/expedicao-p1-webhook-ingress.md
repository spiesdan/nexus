---
impacto: capacidade_nova
secao: adicionado
titulo: Expedição P1: ingress de webhook da zona com HMAC e inbox idempotente (C-05)
---

A ponte MIT da Expedição ganha o ingress servidor-a-servidor `POST /api/v1/expedicao/webhooks/fleetbase/[rota]` (sem cookie/sessão, allowlist pública própria): o endpoint é resolvido pelo SHA-256 do token opaco da rota, o segredo HMAC por org é decifrado no servidor com AAD=`organization_id` e a assinatura `X-Fleetbase-Signature: t=<unix>,v1=<hex hmac_sha256(t.body)>` é conferida em tempo constante sobre o corpo bruto, com janela de ±300 s. O header legado `Signature` é ignorado, `company_uuid` divergente do mapa da org é rejeitado e auditado, e o payload só persiste `id`/`event`/hash na inbox `(organization_id, event_id)`: retry idêntico responde duplicado sem efeito e o mesmo id com corpo diferente vira conflito auditado e descartado. Inclui cifra AES-256-GCM por org com chave fora do banco (`EXPEDICAO_CRED_AES_KEYS`/`KID`, opcional e fail-closed), testes unitários/rota e o contrato de eventos base→BFF documentado no ADR-002.
