---
impacto: nada_mudou
secao: alterado
titulo: A captura da Expedição fotografa as subtelas de rota e o seed grava rota_versao
---

O seed da captura passou a devolver também `/app/expedicao/<id>/rota`, onde
ficam o selo Proposta/Publicada e o botão Publicar — a raiz só mostra a carga.
E as duas cargas declaram `rota_versao` explicitamente: o insert em lote usa a
união das chaves, e a omissão mandava NULL, violando o NOT NULL.
