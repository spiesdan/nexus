---
impacto: capacidade_nova
secao: adicionado
titulo: Fuso horário da organização nos pedidos do console (BFF)
---

O BFF de pedidos do console (`GET /api/v1/expedicao-bff/commercial-orders`) passa a resolver o fuso da organização em `organizations.timezone` e devolvê-lo em `data.fuso_horario` na lista. O mesmo fuso passa a valer para a janela de `de`/`ate` (antes fixa em `America/Sao_Paulo`); quando o campo está ausente, vazio ou inválido, ou a leitura do fuso falha, o comportamento se mantém em `America/Sao_Paulo` e a lista continua respondendo. O detalhe (`/commercial-orders/:id`) e o formato dos pedidos não mudam.
