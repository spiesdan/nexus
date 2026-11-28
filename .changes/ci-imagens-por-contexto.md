---
impacto: nada_mudou
secao: alterado
titulo: O CI constrói só a imagem cujo contexto o PR tocou
---

O `publish-image` reconstruía as oito imagens em todo PR, e `maps-scraper`
sozinho levava 9,7–16,6 min — ele definia o relógio de PRs que nem tocavam no
contexto dele. A matriz passou a ser um catálogo dinâmico: contexto `.` (app,
worker, scheduler, mercos) constrói sempre; contexto próprio (sidecar fiscal,
ocr, rota, maps-scraper) só quando um caminho dele mudou. Tag e dispatch
continuam construindo todas. Medido: 4,5–17,4 min de economia por PR.
