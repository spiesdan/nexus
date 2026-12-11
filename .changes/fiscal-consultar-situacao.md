---
impacto: capacidade_nova
secao: adicionado
titulo: A leitura da situação da nota na SEFAZ fica pronta para as ações fiscais
---

A leitura da situação da nota na SEFAZ entra como pré-requisito: o sistema passa
a poder reler situação, motivo e protocolo antes de escrever, e as ações de
correção, cancelamento e carta de correção passam a usá-la no PR seguinte. Se a
nota mudou desde que a ação foi proposta, a execução aborta em vez de agir sobre
um estado velho.

A leitura nova (`/consultar` do serviço fiscal) devolve só situação, motivo e
protocolo, nunca o XML completo da nota. O serviço passou a aceitar certificado
apenas sob `/certs/` e a não devolver detalhe técnico da falha (corpo SOAP,
caminho de arquivo). Retry, quando houver, é só de transporte/timeout/5xx: uma
resposta da SEFAZ não se repete, e `656` espera 60 minutos.
