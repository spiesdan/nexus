---
impacto: capacidade_nova
secao: adicionado
titulo: Agente de WhatsApp monta o relatório do dia
---

O MCP ganhou a tool de leitura **crm_daily_report**, que devolve o dia da
operação num resumo só: pedidos criados, notas emitidas com os impostos do XML,
clientes novos, conversas atendidas, vendas por cidade e por forma de pagamento,
o total do mês até agora e as campanhas ativas com abordagens e respostas.

As vendas saem da mesma fonte da tela de Pedidos e do resumo de vendas
(`commercial_orders`), com rascunho e cancelado fora. O retorno diz a fonte e a
janela de cada bloco, e o dia é o comercial, no fuso da organização. Quando o
XML da nota não existe, o total de impostos vem nulo com o motivo — nunca zero
inventado. A organização vem do token, nunca do pedido do modelo.
