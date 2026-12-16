---
impacto: nada_mudou
secao: corrigido
titulo: Pedido criado pela IA não recebe mais nome mascarado do cadastro
---

Quando o cadastro do cliente estava com o nome mascarado (`****`), o pedido
podia nascer com essa máscara no nome do cliente e levá-la para a tela e para
o PDF. Agora a máscara não é aceita como nome do cliente: na criação do pedido
a IA e a tela recusam o nome inválido em vez de gravar `****`, e o cadastro
pula a máscara para usar o próximo nome disponível (ou "Sem nome" se não
houver nenhum).

Corrigir o nome do contato também passou a atualizar o nome dos pedidos ainda
abertos, sem nota viva, que estavam vinculados a ele. Pedidos já faturados,
expedidos, entregues ou cancelados, e qualquer pedido com nota, continuam
intactos: o documento fiscal já emitido não é reescrito.
