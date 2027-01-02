---
impacto: nada_mudou
secao: corrigido
titulo: console-mfa mantém o cliente Supabase e chama admin.getUserById/listFactors como métodos
---

Corrige o achado bloqueante P4.1/G2 em `lib/expedicao-bff/console-mfa.ts`: `verificarUsuarioMfa` deixa de desacoplar `client.auth.admin.getUserById` e `client.auth.admin.mfa.listFactors` e passa a chamá-los como métodos do cliente (supabase-js 2.119.2 depende de `this`; desacoplado lançava e toda sessão opaca `nexus_session` respondia 503 `indisponivel`). Sem mudança de contrato, rota ou resposta: sessão Supabase (browser) segue igual e a sessão opaca volta a validar usuário/MFA. Teste de regressão em `tests/unit/expedicao-console-mfa-admin-bind.test.ts` (bound ok, desacoplado → `indisponivel`).
