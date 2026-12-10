---
impacto: capacidade_nova
secao: adicionado
titulo: Agente passa a consultar as notas fiscais emitidas
---

O agente ganha uma leitura fiscal em três modos: sem parâmetro devolve a última
nota emitida; com o id da nota abre os itens e os eventos da SEFAZ; com período
lista as notas com filtro de status e o total do intervalo. Impostos vêm do XML
(ICMS+IPI+PIS+COFINS) e a data de emissão, do fuso da organização. Sem nota ou
sem XML, a resposta diz o motivo em vez de estimar; nada emite ou cancela.

Uma capacidade só, de propósito: três leituras quase iguais custavam três vagas
no teto de capacidades por agente e tornavam impossível ligar "Atender" e "Não
perder o cliente" juntos.
