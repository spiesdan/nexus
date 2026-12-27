---
impacto: nada_mudou
secao: adicionado
titulo: CI do Nexus bloqueia rota nova da Expedição sem caso adversarial G2
---

O job obrigatório `verify` passa a rodar o gate G2 rota→caso adversarial
(C-07): `scripts/ci/g2-rota-caso.mjs` exporta o manifesto real das rotas do
BFF da Expedição no head (rotas sob `app/api` dos namespaces `expedicao` e `expedicao-bff`, `/sobre-e-licencas`), filtra
o mapa real do catálogo QA v1.8 e roda o validador oficial
(`qa/expedicao-p1-g2/catalogo/validar_suite_g2.mjs`). Toda rota real precisa de
ao menos um caso adversarial negativo mapeado; rota nova sem caso reprova o
CI. O próprio passo executa o autoteste do validador (15 mutações) e o
autoteste do gate (rota nova sem caso = vermelho). Nenhum comportamento do
produto muda.
