---
impacto: nada_mudou
secao: corrigido
titulo: O painel de saúde deixa de acusar importação do Mercos parada sem estar
---

O check de importação do Mercos no `/api/v1/health` passou a comparar o topo
real da lista do Mercos com o maior número já conhecido no banco. Antes, ele
tratava o "a importar" do coletor — que conta também pedidos já conhecidos que
a janela reabre — como se fossem pedidos acima do corte. Resultado: uma
instalação saudável aparecia `degraded`, com a mensagem "12 pedido(s) acima do
corte" mesmo quando o topo da lista estava abaixo do maior pedido conhecido e
nenhuma importação estava parada.

Não muda o que o sistema faz com pedidos: só o sinal de saúde. Quem monitora
volta a ver `healthy` quando não há importação parada de verdade.
