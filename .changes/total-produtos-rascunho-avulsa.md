---
impacto: nada_mudou
secao: corrigido
titulo: Rascunho de NF-e avulsa mostra o total dos produtos ao vivo
---

Na venda avulsa de NF-e, cada item agora mostra o próprio subtotal (já com o desconto do item) e, abaixo dos itens, o bloco "Resumo da venda" traz o Total dos produtos em destaque, os descontos de cada item apenas como informação (já aplicados no subtotal, sem descontar duas vezes), o frete em reais quando existe e o Total da nota (produtos + frete), igual à conta que o servidor usa ao emitir. Tudo atualiza a cada mudança de quantidade, preço, desconto ou frete e ao retomar um rascunho, sem salvar nem emitir; com zero itens mostra R$ 0,00 e não há linha de impostos. O rótulo do preço do item foi corrigido de "Preço (centavos)" para "Preço unitário (R$)" — o valor digitado em reais e o payload continuam os mesmos. Nenhum schema, rascunho salvo ou regra fiscal muda.
