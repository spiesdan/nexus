---
impacto: capacidade_nova
secao: adicionado
titulo: Menu Expedição leva ao console novo quando ativo, com URL configurável
---

Quando `EXPEDICAO_CONSOLE_EMBER_ENABLED=true` e a organização da sessão está na
allowlist `EXPEDICAO_CONSOLE_EMBER_ORGS`, o item **Expedição** do menu do Nexus
(sidebar, dock mobile, ⌘K e busca) passa a levar para a URL pública da zona
configurada em `EXPEDICAO_CONSOLE_EMBER_URL` (ex.: `https://expedicao.exemplo.com`), na
mesma aba. A URL não é hardcoded — respeita white-label/multi-tenant — e só é
aceita se for `https://` válido, sem usuário/senha, query ou fragmento.

Com a flag desligada, a organização fora da allowlist, ou a URL ausente ou
inválida, o item segue para `/app/expedicao`, que continua sendo a tela antiga
sem redirect (fallback seguro). O cliente recebe apenas o href final, nunca
flag, allowlist ou id da organização. Sem migration e sem mudança de backend.
