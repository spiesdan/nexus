---
impacto: capacidade_nova
secao: adicionado
titulo: Porta do console Ember em /app/expedicao/console com sessão única do Nexus
---

O Nexus passa a servir o console Ember em `/app/expedicao/console` (mesma
origem), atrás da flag `EXPEDICAO_CONSOLE_EMBER_ENABLED` (default `false` → 404
uniforme) e da allowlist de organizações `EXPEDICAO_CONSOLE_EMBER_ORGS` (UUIDs
separados por vírgula; vazio = ninguém). A porta exige sempre sessão Nexus viva
(`getUser()` + MFA em dia + vínculo/papel viewer+ + org ativa + conexão
`expedicao_conexoes.ativa`), emite/renova o cookie opaco host-only
`nexus_session` (HttpOnly, Secure, SameSite=Strict, Path=/, 20 min) e faz proxy
interno somente GET/HEAD para `http://expedicao-console:4200` na rede
`expedicao-bff`, com SPA fallback, cache imutável para assets com hash, CSP
restritiva e sem repassar `Set-Cookie` do upstream. Sair no Nexus (signout e
signOutEverywhere) passa a revogar também as sessões opacas do console e a
limpar o cookie. Sem migration e sem mudança de UI; a UI antiga continua em
`/app/expedicao`. Para ativar numa instalação: definir
`EXPEDICAO_CONSOLE_EMBER_ENABLED=true`, incluir o UUID da organização em
`EXPEDICAO_CONSOLE_EMBER_ORGS` e reiniciar o app (o container do console na rede
interna é entrega da zona/PR-Z).
