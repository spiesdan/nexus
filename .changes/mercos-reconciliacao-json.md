---
impacto: nada_mudou
secao: corrigido
titulo: Reconciliação do Mercos lê o JSON indentado e para de morrer em "}"
---

A run das 21:00 (mercos-reconciliacao) enfileira a reconciliação; o worker lia
só a última linha do `scripts/mercos-reconciliar.mjs`, que imprime JSON
indentado — a última linha é `}` e o run terminava em error com "Unexpected
token '}'". O parser agora pega o último documento JSON da saída inteira
(indentado, NDJSON e log antes). Nenhum dado muda.
