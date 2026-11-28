---
impacto: capacidade_nova
secao: adicionado
titulo: Separar a carga inteira em um clique
---

A expedição passa a ter uma chamada única para marcar como separados todos os
pedidos ainda pendentes de uma carga em montagem, em vez de um PATCH por pedido.
A resposta diz quantos foram marcados, o total da carga e quantos já estavam
separados; repetir a chamada devolve zero marcado sem reescrever o carimbo. Carga
que já saiu da doca recusa a operação com 409, e a ação fica registrada em um
único evento de auditoria.
