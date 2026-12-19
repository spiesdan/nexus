---
impacto: nada_mudou
secao: corrigido
titulo: Auditoria de tool calls MCP redige PII e segredos
---

A trilha `api_audit_log` de chamadas MCP passa a redigir segredos e PII por chave (inclusive chaves compostas) e por valor em strings (CPF, CNPJ, telefone BR, e-mail e CEP), com limites de profundidade/itens e sem mutar os argumentos. `errorMessage` e `resultSummary` usam o mesmo redator antes dos cortes. Os campos do painel de uso continuam iguais. Linhas antigas não são reescritas.
