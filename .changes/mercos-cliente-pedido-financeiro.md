---
impacto: capacidade_nova
secao: adicionado
titulo: Cliente ganha reposição, mix e atividade; pedido usa condições de pagamento cadastradas
---

A ficha do cliente passa a ter **Sugerir reposição** e **Analisar mix e risco** calculados do histórico real de compras, e a aba Histórico ganha **Registrar atividade** (meio, data, resultado e observação) gravando em `commercial_activities`, com leitura filtrada por contato.

No novo pedido, o card da **última compra** mostra número, itens e total do pedido anterior; o item exibe há quantos dias o produto foi comprado; e a **condição de pagamento** deixa de aceitar texto livre: o seletor lista só as condições ativas cadastradas pela organização. O Financeiro ganha a aba **Configurações** para cadastrar condição (nome e dias), na mesma tabela que o pedido consome. Instalação nova começa sem condição: cada empresa cadastra as suas.

Configurações ganha busca local no hub, o rótulo **Formas e condições de pagamento** e o card **Atualização do sistema** para o admin da instalação.
