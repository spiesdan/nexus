---
impacto: nada_mudou
secao: adicionado
titulo: Tokens dos papéis de mapa da Expedição v2 (F1) prontos para o preview atrás de flag
---

Define em `app/globals.css`, nos dois temas, os papéis `--map-*` e `--map-state-*` (fundo, ruas, água, parque, rótulo, bloco, rota, halo, rota secundária, estados pendente/próxima/ativa/concluída/problema, anel e texto do pino, atribuição) e suas pontes em `@theme inline`. O estado pendente no escuro foi ajustado para `#5f7189` para cumprir os dois pisos (texto branco ≥4,5:1 e ≥3:1 contra o fundo do mapa). A rota secundária foi escurecida no claro (`#7d7a74`) e clareada no escuro (`#83888d`) para medir ≥3:1 contra todas as superfícies do mapa (fundo, ruas, via principal, água, parque e quadra), e o teste cobre as 18 pontes `--color-map-*`. Ainda não há tela nova usando os papéis; a UI antiga e o comportamento do produto seguem iguais.
