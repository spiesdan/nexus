---
impacto: nada_mudou
secao: adicionado
titulo: Contrato p4204-v1 — P4.2-04 Turnos / Horas (turnos, horas, intervalos/OnBreak, escala) e BFF de console
---

Adiciona o contrato versionado `p4204-v1` em `docs/expedicao/contrato-p4-2-04-turnos-horas.md` (somente documento; sem código, migration ou mudança de comportamento): domínio Turnos/Horas/Intervalos/Escala com códigos canônicos e defaults técnicos conservadores, 24 rotas de console da zona sob `/v1/expedicao/turnos` (API key da organização, `company_uuid` só da sessão, RLS por org e vínculo motorista↔org com 404 uniforme, `Idempotency-Key` obrigatória, auditoria append-only, rate limit, flag `p4_2_04_turnos=false` → 404 `modulo_desativado`), BFF same-origin em `/api/v1/expedicao/turnos` (sessão de console, RBAC viewer lê/manager escreve, CSRF/Origin, tenant só da sessão, allowlist fechada, HMAC interno fail-closed BFF→zona, envelopes `{data,meta?}`/`{error,codigo,erros?}`, headers `no-store`/`nosniff`/`Referrer-Policy`), rotas previstas do app (P5 HOLD) com a tabela campo a campo de `v3/data/shifts.ts` e a seção de lacunas D-xx `PENDENTE` (limites de jornada, regra de escala, notificações, arredondamento, timezone, disponibilidade, retenção). Nada é ativado: a flag segue `false` por padrão e a ativação exige L10 + L3/L4/L6/L7.
