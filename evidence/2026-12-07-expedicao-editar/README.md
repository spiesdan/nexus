# Evidência — Editar placa e motorista na carga (2026-12-07)

Capturas do PR #1155, com a carga em montagem e o botão **Editar** no cabeçalho.

- [1440](evidence/2026-12-07-expedicao-editar/editar-1440.png) — botão outline
  com rótulo no cabeçalho.
- [390](evidence/2026-12-07-expedicao-editar/editar-390.png) — ícone 44×44 no
  cabeçalho, sem abrir o menu “…” e sem duplicar a ação.

Reproduzir: `pnpm exec playwright test tests/e2e/expedicao-editar-carga.spec.ts`
(os arquivos saem em `test-results/` via `test.info().outputPath`).
