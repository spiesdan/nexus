---
impacto: nada_mudou
secao: alterado
titulo: Publicar a carga não exige mais placa; motorista continua obrigatório
---

O campo **Placa** deixou de ser obrigatório para pôr a carga na rua. A tela de
rota não mostra mais **Falta placa** nem desabilita **Publicar rota** por causa
dele: com o motorista preenchido e a separação conferida, a publicação acontece
mesmo que o veículo ainda não esteja identificado. O motorista continua
obrigatório e a mensagem de bloqueio fala só dele.

Quando a placa é preenchida, o formato continua validado (Mercosul `ABC1D23` ou
antiga `ABC1234`) e a grafia é normalizada. A distribuição por veículo também
continua recusando a carga sem placa quando não há veículo da frota escolhido
para assumir a capacidade. No romaneio e nas telas, a placa vazia aparece como
vazio, sem `undefined` ou `null`.
