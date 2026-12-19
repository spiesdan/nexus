---
impacto: nada_mudou
secao: adicionado
titulo: Medição opcional de tempos por etapa na lista de conversas
---

Foi adicionada uma instrumentação opcional, desligada por padrão pela variável `PERF_TIMING_CONVERSATIONS=false`, para medir os tempos por etapa de `GET /api/v1/conversations`. Quando ligada, registra apenas uma linha com o identificador da requisição, a rota, o tempo total e os tempos de autenticação, organização, consulta, nome do atendente e montagem da resposta, sem dados pessoais ou da organização. Com a flag desligada, nenhum log extra é gerado e a resposta não muda.
