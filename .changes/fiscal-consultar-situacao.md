---
impacto: capacidade_nova
secao: adicionado
titulo: O sistema relê a situação da nota na SEFAZ antes de mexer nela
---

A correção, o cancelamento e a carta de correção passam a reler a nota no
provedor antes de transmitir. Se a nota mudou desde que a ação foi proposta, a
execução aborta em vez de agir sobre um estado velho.

A leitura nova (`/consultar` do serviço fiscal) devolve só situação, motivo e
protocolo, nunca o XML completo da nota. O serviço passou a aceitar certificado
apenas sob `/certs/` e a não devolver detalhe técnico da falha (corpo SOAP,
caminho de arquivo). Retry, quando houver, é só de transporte/timeout/5xx: uma
resposta da SEFAZ não se repete, e `656` espera 60 minutos.
