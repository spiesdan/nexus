---
impacto: nada_mudou
secao: corrigido
titulo: Orçamento vai em PDF pelo WhatsApp do próprio operador
---

O botão "Enviar por WhatsApp" mandava só o texto com o link — o PDF nunca
chegava ao cliente. Agora ele gera o PDF do orçamento, baixa o arquivo
(`orcamento-{numero}.pdf`) e abre a conversa no WhatsApp de quem clicou, com a
mensagem e o link já preenchidos; o operador anexa o PDF. Nada sai pela sessão
de WhatsApp da organização.

Sem telefone no cadastro, a aba não abre: o PDF e o link continuam na tela para
copiar. Se o navegador bloquear a nova aba, a tela avisa e oferece o botão de
tentar de novo.

O cabeçalho impresso passa a dizer "Empresa" (o dono não representa ninguém) e
usa o nome comercial configurado em `settings.pdf_nome`, caindo na razão social
quando não houver. A NF-e continua lendo `legal_name`.
