# Rotação do segredo de serviço do exchange SSO da Expedição (F-6 / A-03a)

Aplica-se a `EXPEDICAO_SSO_SERVICE_SECRET` (header `x-internal-secret` de
`POST /api/internal/expedicao/sso/exchange`).

## Janela de rotação (≤ 24 h)

1. Gere o segredo novo no servidor (nunca no browser/chat/log):
   `openssl rand -hex 32`.
2. Configure `EXPEDICAO_SSO_SERVICE_SECRET` = segredo novo e
   `EXPEDICAO_SSO_SERVICE_SECRET_PREVIOUS` = segredo atual (o que estava em uso).
   Ambos precisam ter ≥ 32 caracteres; o atual ausente ou curto mantém o
   exchange fechado com 503 (fail-closed, sem fallback para `INTERNAL_SECRET`).
3. Atualize o chamador de serviço (BFF) para enviar o segredo novo e reinicie
   os processos envolvidos.
4. Janela máxima de 24 h: depois de confirmar que só o segredo novo é usado,
   remova `EXPEDICAO_SSO_SERVICE_SECRET_PREVIOUS` e reinicie. Só o anterior
   apresentado → 401.
5. O par de segredos é aceito apenas na verificação da rota; `previous` nunca
   substitui o atual ausente/curto.

## Escopo no P1

- Allowlist de rede no P1: `/api/internal/expedicao/sso/exchange` não é
  publicado em ingress público; só a rede interna do compose (BFF como único
  chamador), registrado no relatório de configuração do staging.
- mTLS/allowlist de IP no ingress ficam para P2/P3, antes de qualquer dado real.
- O segredo nunca é logado, auditado ou devolvido em resposta.
