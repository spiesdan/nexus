---
impacto: nada_mudou
secao: adicionado
titulo: BFF do console P4.2-09 — settings/flags por organização e relatórios sob demanda
---

Adiciona o BFF do console para o contrato `p4209-v1` (backend da zona P4.2-09): allowlist fechada das 9 operações sob `/api/v1/expedicao-bff` (`GET/PUT settings/:categoria`, `GET settings`, `GET settings/auditoria`, `GET flags`, `PUT flags/:flag`, `GET relatorios/{resumo,tentativas-entrega,widgets-home}`), com sessão de console (viewer lê, manager escreve), tenant só da sessão, `Idempotency-Key` nos PUT, corpo/query estritos, envelope `{data,meta?}`/`{error,codigo,erros?}` preservado, `Cache-Control: no-store, private` e 503 fail-closed. Sem migration, sem flag nova e sem mudança para instalações que não usam a Expedição.
