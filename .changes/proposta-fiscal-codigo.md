---
impacto: nada_mudou
secao: adicionado
titulo: A proposta fiscal ganha tabela e o código de confirmação é interceptado
---

O agente fiscal passa a ter onde registrar uma proposta (nota, ação, estado anterior e prazo) sem gravar o código de confirmação em claro: a tabela guarda só o HMAC com salt. O ingest do WhatsApp reconhece o pedido explícito (`confirmo 123456`, `cancela 123456`) antes de gravar a mensagem, consome a proposta de forma atômica e redige o corpo, o preview e o corpo cru de `webhook_events_log`. Só o self-chat do número da sessão pode consumir: mensagem enviada para cliente e inbound de terceiro são recusa (uma linha por proposta), nunca confirmação. Enquanto o vínculo telefone→usuário não existir, nada confirma pelo WhatsApp; a escrita fiscal fecha no app com MFA. Nada muda para quem usa o produto hoje: a escrita fiscal em si entra depois do spike.
