---
impacto: nada_mudou
secao: adicionado
titulo: Sentinel mostra quando a importação do Mercos para de trazer pedido
---

O alerta de importação parada existia só no health, e o dono só via abrindo o
JSON. O Sentinel passa a criar uma ocorrência de severidade alta quando a
última importação concluída falhou, quando 3 rodadas seguidas trazem 0 pedidos
novos com pedido acima do corte, ou quando não há atividade de importação há
mais de 26 horas. O caso legítimo de 0 novos (lista no topo) continua
silencioso, e uma rodada seguinte com pedido novo ou com a lista alcançando o
local encerra a ocorrência.
