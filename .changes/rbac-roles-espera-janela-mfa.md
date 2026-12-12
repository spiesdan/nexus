---
impacto: nada_mudou
secao: corrigido
titulo: e2e do RBAC espera a janela de MFA em vez de estourar
---

O login de admin da matriz de papéis tinha um TOTP próprio que não conhecia o
teto de verificações por usuário. Quando a suíte já tinha gastado as 10
verificações da janela de 5 minutos, a tela desabilitava os dígitos e o teste
queimava 30 segundos tentando clicar neles, em vez de esperar.

Agora esse spec usa o login de admin canônico da suíte, que reconhece o aviso
"Muitas tentativas", espera a janela liberar e estende o timeout do teste. A
espera deixa uma linha no log (`mfa_locked em admin — aguardando Ns na janela
...`), para o próximo vermelho mostrar o mecanismo em vez de "failed after 2
attempts".

O teto do passo de e2e no CI sobe de 50 para 70 minutos, e o do job de 60 para
80. A suíte verde medida é de 38m26s a 38m54s; até 3 esperas de janela de MFA
(346s de suíte parada cada) levam o pior caso a cerca de 56 minutos de suíte e
63 minutos de job. Nenhum comportamento de produto mudou.
