---
impacto: capacidade_nova
secao: adicionado
titulo: Relatório diário do MCP enviado ao Boss às 18h
---

Todo dia às 18:00 (America/Sao_Paulo) o Nexus monta o relatório do dia e envia
por WhatsApp ao contato "Boss": atividade, vendas por cidade e forma de
pagamento, mês até agora, notas com impostos do XML e campanhas. O envio é
idempotente por dia — uma vez enviado, não repete. Se o canal recusar
(janela/template), a falha fica registrada com o motivo e nada é marcado como
entregue.
