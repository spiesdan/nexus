---
impacto: capacidade_nova
secao: adicionado
titulo: Relatório do dia às 18:00 no WhatsApp do dono
---

A instalação pode entregar o relatório do dia no WhatsApp de uma pessoa de
confiança, a partir das 18:00 no fuso da organização. O texto é o mesmo da tool
`crm_daily_report`: vendas por cidade e forma de pagamento, pedidos criados,
notas emitidas com impostos, clientes novos, conversas atendidas, o mês até
agora e as campanhas.

É opt-in por organização (`settings.relatorio_diario` com `ativo`, `telefone` e
`nome`); sem essa chave, nada muda e nenhuma mensagem sai. O envio é uma vez por
dia (`daily_report_sends`), e um canal que não entrega texto livre fora da janela
de 24h fica registrado como não enviado, com o motivo — nunca como enviado.
