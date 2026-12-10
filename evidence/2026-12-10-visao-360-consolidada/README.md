# Evidência — Visão geral do cliente consolidada

Bancada estática do componente `VisaoComercial` com o mesmo contrato que o
server component entrega (histórico, financeiro, última compra, recorrentes e
histórico paginado). Dados de exemplo, rotulados: 12 pedidos, R$ 12.480
comprados, R$ 9.300 pagos, saldo R$ 3.180.

- [1440](evidence/2026-12-10-visao-360-consolidada/visao-360-1440.png)
- [390](evidence/2026-12-10-visao-360-consolidada/visao-360-390.png)
- [vazio 1440](evidence/2026-12-10-visao-360-consolidada/visao-360-vazio-1440.png)
- [vazio 390](evidence/2026-12-10-visao-360-consolidada/visao-360-vazio-390.png)

No celular, cada compra vira duas linhas (data, pedido, status, itens e total)
e a paginação mostra o intervalo, sem scroll horizontal. No desktop a tabela
de cinco colunas continua.

No estado sem compra válida, o vazio explica que rascunho e cancelado não
contam e mantém os dois caminhos: "Criar pedido" e "Ver todos os pedidos", que
troca para a aba Pedidos. Para ver o estado vazio na bancada, abra
`bancada.html?estado=vazio`.

Reproduzir:

```bash
node tests/visual/cliente-360/build.mjs /tmp/visao360-bench
```

Abrir `/tmp/visao360-bench/bancada.html`. A jornada com banco real é coberta
por `tests/e2e/cliente-360-resumo.spec.ts` e
`tests/e2e/cliente-360-historico.spec.ts` no CI.
