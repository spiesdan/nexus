---
impacto: nada_mudou
secao: corrigido
titulo: Orçamento em PDF enviado pela sessão de WhatsApp configurada
---

O "Enviar orçamento por WhatsApp" volta a enviar o PDF como documento, agora
pela sessão escolhida em Configurações → Comercial (o número fica em
`organizations.settings.orcamento_pdf.channel_session_id`). A conversa e a
mensagem ficam no inbox, e a legenda é a que o operador editou no modal.

Sem número configurado, sessão caída, cliente ou telefone, a resposta diz o
motivo e NADA é enviado — o link e o PDF continuam na tela como reserva manual.
O PDF público em `/o/<token>` segue com "Ver PDF" e "Baixar PDF", e o cabeçalho
continua com "Empresa" e o nome comercial de `settings.pdf_nome`.
