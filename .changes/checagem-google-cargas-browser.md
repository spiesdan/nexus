---
impacto: nada_mudou
secao: adicionado
titulo: Runner de navegador da checagem Google Maps das cargas
---

Foi adicionado o script `scripts/expedicao/checagem-google-cargas-browser.py`, que
consulta o Google Maps pelo navegador (Playwright, sem API/chave) a partir de uma
lista JSON/JSONL de destinos e grava, por carga, relatório JSON/TSV, HTML e PNG de
cada consulta/ficha e `SHA256SUMS`, em modo somente leitura e retomável. Não altera
telas, banco ou dados da instalação.
