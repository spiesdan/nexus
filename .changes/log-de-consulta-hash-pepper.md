---
impacto: nada_mudou
secao: adicionado
titulo: Helper de log de consultas de IA em hash + metadados com pepper/HKDF (P-3)
---

Consultas de IA passam a ter um helper server-only (`lib/ai/log-de-consulta.ts`) que registra apenas um hash HMAC-SHA256 do texto normalizado e metadados de uma allowlist fechada (organização, papel, recurso, contagem, filtros estruturais), nunca a pergunta ou PII em claro. O pepper explícito (`AI_QUERY_LOG_PEPPER`, 32+ bytes) vence; ausente/vazio, é derivado do `INTERNAL_SECRET` por HKDF-SHA256 com salt/info próprios. Pepper inválido ou curto falha fechado apenas no registro, sem gravar texto cru nem derrubar a requisição.
