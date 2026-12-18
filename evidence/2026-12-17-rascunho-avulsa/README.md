# Rascunho de NF-e de venda avulsa — prova visual (17/12/2026)

A tela real `EmitirNota` foi montada num harness local temporário (dados
fictícios, API interceptada pelo Playwright) em 1440×900 e 390×844, nos temas
claro e escuro. O enquadramento mostra o botão **Salvar rascunho** ao lado de
**Emitir nota**, o feedback verde **Rascunho salvo às HH:MM** e a seção
**Rascunhos salvos** com o registro recém-salvo e as ações **Retomar** e
**Descartar**.

- `desktop-claro.png`: 1440×900, tema claro.
- `desktop-escuro.png`: 1440×900, tema escuro.
- `mobile-claro.png`: 390×844, tema claro.
- `mobile-escuro.png`: 390×844, tema escuro.

O harness temporário não foi versionado; a tela usa os componentes e tokens
atuais. A prova funcional mora nos testes: `tests/unit/nfe-avulsa-rascunho.test.tsx`
cobre salvar sem chamar `/api/v1/invoices`/`validar`, POST → PATCH com versão,
409 sem sobrescrever, retomar todos os campos, descartar com confirmação e
descarte após emissão (inclusive falha no DELETE não bloqueando). A spec
`tests/e2e/notas-rascunho-avulsa.spec.ts` percorre salvar → recarregar → lista →
retomar → salvar de novo → descartar em navegador real; neste ambiente sem
Supabase local ela fica para o CI/QA rodar.
