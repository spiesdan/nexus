---
impacto: nada_mudou
secao: corrigido
titulo: Orçamento no WhatsApp vai em PDF, com o nome comercial da empresa
---

O botão "Enviar por WhatsApp" do orçamento mandava só o texto com o link — o
PDF nunca chegava ao cliente. Agora o mesmo PDF da tela de pedido sobe para o
WhatsApp como documento, com a mensagem atual de legenda. Se o PDF ou o envio
falharem, o texto de sempre continua saindo e a resposta diz o motivo.

O cabeçalho impresso passa a dizer "Empresa" (o dono não representa ninguém) e
usa o nome comercial configurado em `settings.pdf_nome`, caindo na razão social
quando não houver. A NF-e continua lendo `legal_name`.
