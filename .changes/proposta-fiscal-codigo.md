---
impacto: nada_mudou
secao: adicionado
titulo: A proposta fiscal ganha tabela e o código de confirmação é interceptado
---

O agente fiscal passa a ter onde registrar uma proposta (nota, ação, estado anterior e prazo) sem gravar o código de confirmação em claro: a tabela guarda só o HMAC com salt. O ingest do WhatsApp reconhece o pedido explícito (`confirmo 123456`, `cancela 123456`) antes de gravar a mensagem, consome a proposta de forma atômica e redige o corpo. O caminho do dono é a mensagem enviada do próprio aparelho (`fromMe`); mensagem de contato cliente não confirma e gera evento de recusa. O código também é apagado do corpo cru arquivado em `webhook_events_log`. Nada muda para quem usa o produto hoje: a escrita fiscal em si entra depois do spike.
