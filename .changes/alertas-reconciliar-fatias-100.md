---
impacto: nada_mudou
secao: corrigido
titulo: Reconciliação de alertas em lotes evita erro de URL longa
---

A rotina que reconcilia alertas operacionais passou a consultar e atualizar os alertas em lotes de 100 registros, em vez de enviar todos os identificadores numa única consulta. Com isso, organizações grandes deixam de ver falhas de "URL longa" na leitura dos alertas resolvidos e na resolução em massa. Falha em um lote é registrada com a causa original e não impede os demais lotes de serem processados.
