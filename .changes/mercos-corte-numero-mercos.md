---
impacto: nada_mudou
secao: corrigido
titulo: Importação do Mercos volta a trazer pedido novo (corte por numero_mercos)
---

O worker derivava o corte de `max(numero)` das linhas `origem='mercos'`. Desde a
0344/0350, um pedido do Mercos que colide com número local recebe um `numero`
na série local (70001..70006) e guarda o número do ERP em `numero_mercos`. Com
isso o corte virava 70006 e o coletor parava na primeira página (maior 19903),
importando zero desde 05/12. O defeito ficava escondido enquanto havia pedido
aberto na janela de revisão, porque o corte recuava até ele.

Agora o corte é `max(numero_mercos)` das linhas `origem='mercos'`, e a revisão
também ordena por `numero_mercos`. A janela `de` sai do `created_at` da mesma
linha. Nenhum pedido é renumerado; os seis da colisão continuam como estão.
