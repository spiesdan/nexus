---
impacto: nada_mudou
secao: adicionado
titulo: Lista, popup e detalhe dizem "Porta" e a precisão do pino
---

A rota passa a mostrar a fonte do pino e a precisão em metros na lista de
paradas, no popup do mapa e no detalhe da parada: "Porta · 6 m" para
entrada/manual/cnefe; "Pino de rua/bairro/cidade" continua como aproximação;
sem `geo_precisao_m`, o número não aparece. O texto de fonte e precisão entra
no nome acessível do pino, não só no visual. A API de `/rota` devolve
`geo_precisao_m` por parada.
