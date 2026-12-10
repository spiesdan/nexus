---
impacto: nada_mudou
secao: adicionado
titulo: A proposta fiscal ganha tabela e o código de confirmação é interceptado
---

O agente fiscal passa a ter onde registrar uma proposta (nota, ação, estado anterior e prazo) sem gravar o código de confirmação em claro: a tabela guarda só o HMAC com salt. O ingest do WhatsApp reconhece o código de 6 dígitos antes de gravar a mensagem, consome a proposta de forma atômica e redige o corpo. Nada muda para quem usa o produto hoje: a escrita fiscal em si entra depois do spike.
