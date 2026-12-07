---
impacto: exige_acao
secao: alterado
titulo: Nota de 2027 não sai com a alíquota de teste do IBS/CBS
---

O grupo IBSCBS de transição (cClassTrib 000001, IBS-UF 0,10% e CBS 0,90%) é
correto para 2026 e **tributo errado** a partir de 2027. Agora a emissão
decide pela competência: até 31/12/2026, sai como hoje; a partir de
01/01/2027, só sai com o grupo se a organização tiver o RTC/cAtivSN
configurado. Sem ele, a nota é emitida **sem o grupo IBSCBS** — sem destaque
e sem crédito para o destinatário —, com aviso no log por nota.

## Requer atenção

Antes de 01/01/2027, configure o RTC/cAtivSN para as organizações. Sem isso, as
notas de 2027 saem sem o grupo e o cliente não toma crédito de IBS/CBS.
