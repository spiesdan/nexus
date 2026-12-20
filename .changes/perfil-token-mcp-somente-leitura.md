---
impacto: nada_mudou
secao: adicionado
titulo: Perfil de token MCP somente-leitura (sem mcp:write e sem role:ai_operator)
---

O token efêmero MCP ganha perfil explícito: `operador` (default, mantém os escopos atuais) e `somente_leitura`, que nasce com `mcp:read`, `actor:ai_agent` e `agent_run:<runId>`, sem `mcp:write` e sem `role:ai_operator` (papel derivado `agent`). O runtime e o caminho do edge montam `auth`/`ctx` a partir do mesmo perfil; a ponte nega tool de escrita antes do handler e registra a negativa na auditoria com args redigidos. Um agente só-leitura devolve a proposta ao servidor/worker, que grava com o `organization_id` do contexto — não há tool MCP genérica de escrita nesse perfil.
