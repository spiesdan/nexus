# Evidência — Visão geral do cliente (PR A)

Bancada estática do componente `VisaoComercial` com o mesmo contrato que o
server component entrega (histórico, financeiro e última compra), dados de
exemplo: 12 pedidos, R$ 12.480 comprados, R$ 9.300 pagos, saldo R$ 3.180.

- [1440](evidence/2026-12-07-cliente-360/cliente-360-1440.png)
- [390](evidence/2026-12-07-cliente-360/cliente-360-390.png)

Reproduzir: `node tests/visual/cliente-360/build.mjs /tmp/cliente360-bench` e
abrir `/tmp/cliente360-bench/bancada.html`. O e2e com banco real
(`tests/e2e/cliente-360-resumo.spec.ts`) roda no CI.
