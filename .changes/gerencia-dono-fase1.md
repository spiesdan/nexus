---
impacto: capacidade_nova
secao: adicionado
titulo: Gerência · Fase 1: dono da organização e proteção do responsável
---

A organização ganha um **dono do CNPJ** (`organizations.owner_user_id`), distinto do papel `admin`: o backfill escolhe o `created_by` quando é admin ativo e não é administrador de plataforma, senão o admin ativo mais antigo, e deixa sem dono quando não há admin elegível (fail-closed). O gate `requireOrgOwner` responde `GET /api/v1/gerencia/acesso` com 200 só para o dono (403 para admin não-dono, outra organização e platform_admin; 401 sem sessão; MFA em dívida bloqueia), e a área `/app/gerencia` não renderiza dado para não-dono. Na Equipe (e no BFF de membros), o responsável da organização não pode ser rebaixado nem revogado (409), com gatilho no banco como backstop contra qualquer caminho de escrita; mudar o dono diretamente (`owner_user_id`) é bloqueado inclusive para platform_admin e service role, e a FK usa `on delete restrict`.
