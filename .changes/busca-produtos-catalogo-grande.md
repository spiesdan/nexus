---
impacto: nada_mudou
secao: corrigido
titulo: Busca de produtos acha itens de catálogos grandes (acima de 1.000)
---

No criador de pedido e nas demais buscas de produto, procurar por palavra-chave agora encontra itens de catálogos com mais de 1.000 produtos — como o código 720 (VERDINHA 2,6KG) ou qualquer outro fora do primeiro lote. O filtro é feito no banco antes do limite, usando a mesma regra de busca (caixa, acento, palavra-chave, número/unidade e código exato/EAN no topo). A resposta continua no formato `{data}`, com ativos e inativos, e o limite pedido é aplicado depois do ranking. Nenhum dado de produto ou preço é alterado.
