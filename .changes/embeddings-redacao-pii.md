---
impacto: nada_mudou
secao: corrigido
titulo: Embeddings redigem PII antes de chamar o provedor (B-3/P-2)
---

A fronteira única de embedding (`lib/ai/embed.ts`) passa a aplicar o redator determinístico (`anonymize`) e a guarda final (`detectResidualPii`) antes de chamar o provedor: CPF, CNPJ (formatado e sem máscara), telefone, e-mail, CEP e nomes do dicionário PT-BR saem como marcadores (`[CPF]`, `[CNPJ]`, `[NOME]` etc.) e nunca em claro. Se ainda restar resíduo detectável, o envio é bloqueado (falha fechada) sem chamar o provedor. Busca na base de conhecimento, ingestão (FAQ/documento) e o worker de resposta herdam a proteção; o conteúdo gravado no acervo do cliente permanece o material original.
