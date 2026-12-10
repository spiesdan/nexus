---
impacto: nada_mudou
secao: corrigido
titulo: Cenário do teto de capacidades acompanha o teto de 31
---

O e2e do painel de capacidades prendia "faltam 1 vaga" em literal. Com o teto
em 31 e o pacote Atender em 24, o cenário passou a estourar por 2 e a suíte
critical ficou vermelha só no push da main.

O cenário agora vem de uma fonte única: seed de 8 + Atender (22 automáticas +
2 críticas) = 32 contra 31, recusa por 1 vaga; desligar uma do seed deixa 31.
O e2e captura o número do aviso e exige pelo menos 1; a margem exata fica no
gate unitário, que roda no verify e reprova quando o teto ou o pacote mudarem.
