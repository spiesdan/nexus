---
impacto: nada_mudou
secao: corrigido
titulo: Coletor do Mercos nomeia a conta bloqueada por pagamento e falha rápido
---

Quando a conta do Mercos está bloqueada temporariamente por pagamento não
identificado, o painel de pedidos redireciona para a página de plano e o
coletor ficava esperando o seletor de pedidos por até 60 segundos, terminando
como erro genérico de leitura.

Agora o coletor detecta o redirecionamento para `/meu_plano/` ou o aviso de
bloqueio e falha na hora com o motivo `mercos_conta_bloqueada`. A run e o health
mostram que a conta está bloqueada no Mercos, em vez de só `erro_ao_consultar`.
O dono precisa regularizar o pagamento para a importação voltar.
