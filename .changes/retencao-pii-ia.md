---
impacto: nada_mudou
secao: corrigido
titulo: Retenção de dados de IA e aprovações passa a aplicar prazos e poda
---

O cron diário de retenção passou a limpar também a telemetria de IA e as propostas do flywheel após 180 dias, as chaves de idempotência vencidas, e os pedidos de aprovação expirados (24 horas, com os argumentos apagados) e linhas resumidas com mais de 30 dias. Os prazos legais já existentes (fila, auditoria, agenda e captação) não mudaram. A política completa, com dono, quem lê, lugar, prazo e forma de exclusão de cada dado, está em docs/architecture/retencao-pii-ia.md.
