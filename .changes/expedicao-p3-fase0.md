---
impacto: capacidade_nova
secao: adicionado
titulo: Prévia interna da nova Expedição e página pública Sobre e licenças
---

Adiciona a rota interna `/app/expedicao/fase0` (não linkada no menu e sem substituir a aba atual) com dados sintéticos determinísticos, faixa persistente de amostra, lista, mapa em modo simplificado com os tokens do `#1378`, drawer em 3ª coluna/sheet, timeline com rótulos humanos e estados honestos S-01/S-02/S-03/S-04/S-07/S-10/S-11/S-13. Cria o cliente tipado/adaptador de fixture em `lib/expedicao-bff/` sem chamadas reais. Publica `/ajuda/sobre` na allowlist exata com estado “Não configurado” e links “Sobre e licenças”/“Código-fonte (AGPL)” no login. Sem merge/deploy/tag; a rota é prévia da P3-Fase 0 e será removida na virada P7.
