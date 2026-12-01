---
impacto: nada_mudou
secao: corrigido
titulo: Orçamento em PDF pelo compartilhamento do celular e link no desktop
---

O botão "Enviar por WhatsApp" mandava o PDF pela sessão da organização, o que
não é o que o dono quer. Agora abre um modal com a mensagem editável e o
telefone do cliente: no celular, o PDF vai pelo compartilhamento do sistema
(Web Share) com o WhatsApp como destino; no computador, o arquivo é baixado
como `orcamento-{numero}.pdf` e a conversa abre em `wa.me` — arrastar o PDF é
o que o WhatsApp Web aceita. Sem telefone, nada abre sozinho: a mensagem fica
copiável e o PDF baixado.

Nada sai pela sessão de WhatsApp da organização e nenhuma conversa entra no
inbox. O link público `/o/<token>` ganhou "Ver PDF" e "Baixar PDF", servidos
pelo mesmo token assinado.

O cabeçalho impresso segue com "Empresa" e o nome comercial de
`settings.pdf_nome`.
