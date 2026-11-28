---
impacto: nada_mudou
secao: corrigido
titulo: Selo da rota só diz Publicada quando a carga saiu para a rua
---

Na tela de rota, salvar a ordem de uma carga ainda em montagem fazia o selo
dizer **Publicada** — e o botão **Publicar rota** continuava ao lado, no mesmo
estado. O campo `rota_em` é gravado ao salvar a ordem, não ao publicar; por
isso ele não serve de prova.

Agora o selo segue o estado canônico: **Proposta** até a carga virar
**em rota**, **Publicada** depois disso e **Concluída** no fim. O horário
"Publicada em" usa a saída para a rua (`started_at`), não o salvamento da
ordem. **Publicada** nunca coexiste com o botão de publicar.
