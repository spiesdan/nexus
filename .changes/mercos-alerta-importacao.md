---
impacto: nada_mudou
secao: adicionado
titulo: Health avisa quando a importação do Mercos para de trazer pedido novo
---

O silêncio de 05/12 a 08/12 saiu como "success 0 novos". O resumo da run agora
guarda o topo da lista do Mercos (`maior_numero_lista`) e quantos pedidos estão
acima do corte (`a_importar`), e o health compara com o maior `numero_mercos`
conhecido: 3 runs seguidas sem novos **com pedido acima do corte** deixam o
check `mercos_import` em `degraded` com o motivo. O caso legítimo de 0 novos
(lista no topo, nada acima do corte) continua `ok`.
