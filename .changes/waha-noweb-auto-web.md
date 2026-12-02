---
impacto: nada_mudou
secao: corrigido
titulo: O QR do WhatsApp volta a ser gerado (WAHA 2026.11.1 com auto-web)
---

A imagem do WAHA subiu de `latest-2026.7.2` para `latest-2026.11.1`. A 2026.7.2
anunciava o WhatsApp Web 2.3000.1043857760, e o WhatsApp recusava o login — o QR
não era gerado (upstream #2191/#2198). O engine NOWEB agora recebe
`WAHA_NOWEB_WA_VERSION=auto-web`, que busca a versão mais nova no start e só a
usa se for maior que a embutida; o valor exato (`2.3000.<revision>`) continua
disponível como escape. É bump de dependência de infraestrutura: nenhum
comportamento do produto muda. Instalação que fixou `WAHA_IMAGE` no próprio
`.env` continua com o valor dela — o default novo do compose vale para quem não
fixou.
