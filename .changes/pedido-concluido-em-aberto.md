---
impacto: nada_mudou
secao: alterado
titulo: Pedido concluído no ERP aparece como Em aberto e leva à expedição
---

O pedido que fecha a venda no ERP deixa de ser chamado de **Concluído** na
tela. Ele aparece como **Em aberto** na lista, no filtro, na pill, na ficha e
nas compras do cliente, porque ainda falta o passo que importa: entrar numa
carga. O dado continua o mesmo (`concluido`) e nada é reescrito no banco.

Na ficha, a pill **Em aberto** vem acompanhada de **Concluído no Mercos** (ou
**Concluído no ERP**, quando o pedido é local), para não apagar de onde veio o
fechamento. O próximo passo é **Incluir na expedição**, um link para a fila de
montagem da carga — não um botão que muda o status sem carga. Quando o pedido
entra numa carga, ele vira **Expedido** e sai do filtro **Em aberto**.

A pill deixou o verde (que lia como fluxo terminado) e usa o tom de espera.
Nenhuma regra, CHECK ou transição mudou; o filtro **Em aberto** continua
devolvendo exatamente os mesmos pedidos que o filtro por `concluido` devolvia.
