---
impacto: nada_mudou
secao: corrigido
titulo: CNEFE ganha caminho operacional (índice, dry-run e execução)
---

O CNEFE passa a ter comandos de pacote (`pnpm cnefe:indexar`, `cnefe:destinos`,
`cnefe:avaliar`) e runbook próprio com a sequência de operação: backup da tabela, dry-run,
prova de um destino, `--executar` e re-dry-run. A decisão de imagem fica explícita: a imagem
standalone não leva `scripts/`/`tsx`, então a janela roda a partir de um checkout (ou container
efêmero com o checkout), sem criar imagem `ops` nesta frente. Nenhuma mudança de comportamento
para o usuário.
