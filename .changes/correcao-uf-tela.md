---
impacto: capacidade_nova
secao: adicionado
titulo: Tela para corrigir a UF dos clientes com ensaio, lote e reversão
---

Até agora a correção de UF só existia no servidor. O gestor ganhou a tela
**Clientes → Corrigir UF**, que gera um ensaio a seco da base inteira e mostra
o que é corrigível, o que precisa de revisão e o que está barrado por NF-e.

O ensaio devolve um código do plano. A aplicação em lote só acontece depois de
o gestor revisar o resumo e confirmar o envio; cada lote fica no histórico e
pode ser revertido por contato ou inteiro. Homônimos como Irati/PR e Irati/SC
não são escolhidos no chute: o gestor confirma a UF atual do cliente ou deixa
para revisão, e a confirmação também pode ser revogada. Correções antigas do
cron aparecem na mesma tela e podem ser desfeitas quando o contato não tem nota
fiscal viva ou emitida.

A correção muda apenas a UF do contato. Cidade, CEP e endereço não são tocados.
