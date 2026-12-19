---
impacto: capacidade_nova
secao: adicionado
titulo: Busca textual, resumo de histórico e catálogo de indicadores da IA Fase 1 (por tenant)
---

Chegam três recursos da IA Fase 1, todos **desligados por padrão** por organização (flags `o01`, `o02`, `o08` por organização em `organizations.settings.ia_fase1` (default desligadas; leitura/escrita por `GET/PATCH /api/v1/settings/ia-fase1`)) e sem nenhuma chamada a modelo ou provedor de IA:

- **Busca textual (O-01):** a paleta ⌘K e a página `/app/busca` consultam contatos, conversas, pedidos, leads, produtos e títulos por busca textual no banco (Postgres FTS, preservando códigos como `PED-12345`) com filtros de entidade, período e status, limite de resultados e link para o registro. Sem resultado, a tela diz que não encontrou e sugere filtros. Com a flag desligada, a busca legada continua valendo.
- **Resumo de histórico (O-02):** a ficha do contato/lead ganha um resumo determinístico e efêmero em blocos, montado na hora com referência e link para cada bloco (nada é gravado no banco; o feedback opcional de "resumo incorreto" só registra hash e motivo fechado em log, sem PII).
- **Perguntar aos indicadores (O-08):** a pergunta sobre os números do mês é respondida por um catálogo fechado de métricas calculadas no servidor, com fonte e período; pergunta fora do catálogo responde que não sabe. O botão só aparece com a flag ligada.
