---
impacto: capacidade_nova
secao: adicionado
titulo: Pin de localização do WhatsApp vira ponto de entrega do pedido
---

Quando o cliente manda o pino do WhatsApp, o CRM passa a guardá-lo: o evento
deixa de ser classificado como texto vazio e de ser descartado antes do INSERT.
A conversa mostra "Localização compartilhada" com nome e endereço — sem
coordenada no texto, que vai para a tela e para o prompt da IA — e o ponto
exato fica em `messages.metadata`, disponível para o fluxo de pedido.

O cadastro do contato não é alterado pelo pin: quem decide mudar endereço
continua sendo o operador.
