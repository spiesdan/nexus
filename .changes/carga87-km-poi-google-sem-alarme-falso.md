---
impacto: nada_mudou
secao: corrigido
titulo: Carga com pino confirmado no Google não mostra mais “sem número” nem “rua aproximada”
---

No modo motorista e no roteirizador, uma parada com ponto confirmado no Google
Maps (`google:poi`) deixava de parecer porta e mostrava alarmes falsos de
“Endereço sem número”, “(rua aproximada)” e “Tentar de novo” só porque o
cadastro tinha `S/N`. Em rodovia, o marco de km no logradouro (ex.: `KM 264 DA
ROD BR 373`) também era tratado como ausência de número.

Agora o pino confirmado no Google é reconhecido junto com entrada, CNEFE,
número do OSM e pino manual; o KM no logradouro vira “marco de km” em vez de
“sem número”. Endereços realmente sem número e sem pino confirmado continuam
mostrando o aviso de sempre.

A proteção também vale no servidor: a geocodificação automática e o backfill
CNEFE não sobrescrevem um ponto confirmado do Google (`google:poi`).
