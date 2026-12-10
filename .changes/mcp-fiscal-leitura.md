---
impacto: capacidade_nova
secao: adicionado
titulo: Agente passa a consultar as notas fiscais emitidas
---

O agente ganha três leituras fiscais: a última nota emitida, uma nota por
número/série ou id com itens e eventos da SEFAZ, e a lista de notas por período
com filtro de status e total do intervalo. Impostos vêm do XML (ICMS+IPI+PIS+
COFINS) e a data de emissão, do fuso da organização. Sem nota ou sem XML, a
resposta diz o motivo em vez de estimar; nada emite ou cancela.
