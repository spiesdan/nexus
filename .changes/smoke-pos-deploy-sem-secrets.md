---
impacto: nada_mudou
secao: adicionado
titulo: O deploy ganha uma prova barata de que a versão nova responde
---

Depois de cada atualização, um workflow manual confere em segundos, sem usar
segredo nenhum e sem escrever nada no alvo, que a instalação responde: a
versão do health é a que se espera, todos os checks estão ok, `/app` manda
para o login e a tela de login renderiza.

O que ele não mede fica escrito no relatório: o sidecar fiscal não é
publicado no domínio, e a jornada de usuário continua sendo do teste
pós-deploy com os secrets do alvo. Nada muda para quem usa o sistema.
