# RTC/IBS-CBS (S3-B #1248) — prova visual (17/12/2026)

Componentes reais (`RtcFiscal`, `FichaDoProduto`) montados num harness local
temporário (não versionado), com dados fictícios e API interceptada pelo
Playwright. Capturas em 1440×1100 (desktop) e 390×844 (mobile), nos temas claro
e escuro, com `fullPage`.

## Configuração da empresa + alíquota mensal

Estado mostrado: modo **Simples Nacional no DAS** selecionado, `cAtivSN 01`,
`CST 000`, `cClassTrib 000001`; modo salvo ainda não configurado. A checklist
mostra a alíquota de 01/2027 ausente e um produto ativo com pendência (link para
`/app/products?busca=SABAO-200`), e o botão **Ativar RTC** fica desabilitado com
o motivo. O formulário de alíquota está preenchido pela linha existente de
12/2026 (partilha oficial do Anexo I: IBS 0,17% / CBS 15,33%), com a prévia
`pIBS_SN 0,0161% · pCBS_SN 1,4487%` e a memória de cálculo; a lista mostra a
linha com fonte Manual, memória, observação e atualizado em.

- `config-desktop-claro.png`
- `config-desktop-escuro.png`
- `config-mobile-claro.png`
- `config-mobile-escuro.png`

## Ficha do produto — aba IBS/CBS (RTC)

Estado mostrado: produto ativo herdando o padrão da empresa (`cAtivSN 01 · CST
000 · cClassTrib 000001 · modo Simples Nacional no DAS`), com CST do item `200`
e cClassTrib vazio (herdando 000001); o status vindo da prontidão aponta a
pendência (par CST/cClassTrib efetivo não combina). A redução de 60% não é
oferecida no Simples puro; a tela traz os avisos do Simples puro com 200035 e
do NCM 9619.00.00 (200035 x 200013, sem alteração automática).

- `produto-desktop-claro.png`
- `produto-desktop-escuro.png`
- `produto-mobile-claro.png`
- `produto-mobile-escuro.png`

O harness temporário foi removido; a prova funcional vive em
`tests/unit/rtc-s3-telas.test.tsx` (17 testes) e na spec
`tests/e2e/rtc-configuracao.spec.ts` (executada pelo CI/QA contra o banco do
e2e; neste ambiente sem Supabase local não foi executada).
