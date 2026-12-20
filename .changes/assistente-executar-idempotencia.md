---
impacto: nada_mudou
secao: corrigido
titulo: Confirmação do assistente exige chave de idempotência
---

Ao confirmar uma proposta do assistente, o servidor agora exige a chave de idempotência no cabeçalho e recusa com aviso quando ela falta ou está fora do formato. Repetir a mesma confirmação com a mesma chave devolve o resultado original uma única vez; reusar a chave com outro pedido é recusado com conflito. Falhas antes do efeito liberam a chave para nova tentativa, e falhas depois de iniciar não duplicam a ação.
