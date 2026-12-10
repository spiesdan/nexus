---
impacto: capacidade_nova
secao: adicionado
titulo: Agente de WhatsApp pode resumir as vendas do dia e do mês
---

O MCP ganhou a tool de leitura **crm_sales_summary**, que responde quanto a loja
vendeu no dia ou no mês, com quantidade de pedidos, ticket médio e o total do
mês. Ela usa a mesma agregação do painel e do `/api/v1/home/mes`, no fuso da
organização, e devolve zero quando não houve venda em vez de estimar.

É leitura e exige papel de agente; a organização vem sempre do token, nunca do
pedido do modelo. Com isso o agente consegue responder "como foram as vendas
hoje" com o número real, em vez de dizer que não tem acesso.
