---
impacto: nada_mudou
secao: corrigido
titulo: Release espera o canal stable em vez de falhar cedo
---

A verificação do canal `stable` no corte da release dava 10 minutos de espera e
desistia antes de a promoção fechar; na 3.10.2 o run de release ficou vermelho com o
canal já alinhado minutos depois. A janela passa a 30 minutos, cobrindo a promoção, e o
step passa a declarar no nome o que ele realmente mede.
