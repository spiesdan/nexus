---
impacto: nada_mudou
secao: corrigido
titulo: Poda diária volta a limpar a série de métricas da API
---

A rotina diária de retenção voltou a apagar as amostras de API com mais de 7 dias. Uma diferença no nome do parâmetro fazia a chamada não encontrar a função no banco, a poda falhar com erro e a rota responder falha; agora o nome enviado pelo cron e o declarado no banco são o mesmo, sem mudar a regra de retenção.
