---
impacto: exige_acao
secao: alterado
titulo: Publicar a carga exige motorista e placa preenchidos
---

Publicar ou iniciar uma carga em montagem agora exige motorista e placa com
texto não vazio. Faltando um dos dois, a API devolve 422 nomeando o campo e a
tela pede o preenchimento antes de publicar. Texto legado continua valendo; a
regra vale no ato, não retroativamente, então carga que já está em rota não é
bloqueada.

## Requer atenção

Preencha motorista e placa na carga antes de clicar em publicar. Cargas já em
rota continuam funcionando sem alteração.
