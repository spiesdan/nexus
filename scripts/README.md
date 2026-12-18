# scripts/

CLI utilities pra operação local e de produção.

## Lista

- `seed-tenant.ts` — Cria um tenant manualmente (modo BPO). Placeholder; implementação na Spec 01.
- `expedicao/checagem-google-cargas.py` — Checagem Google Maps (nome da empresa + endereço) por destino de carga, sem API, em modo relatório; uso/critérios em `scripts/expedicao/README.md`.
- `expedicao/checagem-google-cargas-browser.py` — Runner via navegador Playwright (sem API/chave) por carga, com HTML/PNG por consulta, JSON/TSV e `SHA256SUMS`; uso em `scripts/expedicao/README.md`.

## Convenções

- Todos em TypeScript (executar via `npx tsx scripts/<nome>.ts`)
- Sempre validar input com Zod
- Logar via `console.error` (stderr) pra mensagens operacionais; `console.log` (stdout) só pra output estruturado consumível por pipe
- Operações destrutivas exigem flag `--confirm` ou prompt interativo
- Toda mutação relevante gera entrada em `api_audit_log` com `actor=script:<nome>`
