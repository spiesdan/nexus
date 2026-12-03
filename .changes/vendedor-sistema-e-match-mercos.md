---
impacto: capacidade_nova
secao: alterado
titulo: Conta de sistema não vende, e o vendedor do Mercos é casado sem chute
---

Duas contas da equipe (dono/suporte e motorista) deixam de aparecer nos
seletores de vendedor de Pedidos, Comissões e Faturamento sem perder nenhuma
permissão: a marcação `vende=false` cuida só disso. Quando a conta de sistema
tem um vendedor padrão, o pedido criado por ela sai no nome desse vendedor; sem
padrão, nasce sem vendedor, em vez de ganhar um nome por acaso.

Na importação do Mercos, o vendedor passa a ser casado em níveis — nome completo,
prefixo do e-mail e primeiro nome — e só quando há exatamente um candidato.
Dois homônimos não são mais desempatados pela data de criação: o pedido fica sem
vendedor e a importação registra o caso como ambíguo. O operador não precisa
fazer nada.
