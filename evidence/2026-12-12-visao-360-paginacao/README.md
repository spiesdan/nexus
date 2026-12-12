# Evidência — paginação do histórico com a página atual

Bancada estática do `VisaoComercial` (mesmo contrato do server component), com
12 compras válidas e 3 páginas. A página aberta é marcada com `aria-current="page"`.

- [1440](evidence/2026-12-12-visao-360-paginacao/paginacao-1440.png)
- [390](evidence/2026-12-12-visao-360-paginacao/paginacao-390.png)

Medido no DOM da bancada em 390: o link da página atual tem
`aria-label="Página 1"`, `aria-current="page"` e alvo de **44×44 px**; o link
"Página 2" não tem `aria-current`. A navegação expõe
`Anterior, 1, 2, 3, Próxima`, e a página não tem scroll horizontal
(`scrollWidth − innerWidth = 0`).

Reproduzir:

```bash
node tests/visual/cliente-360/build.mjs /tmp/visao360-bench
# abrir /tmp/visao360-bench/bancada.html
```

A jornada com banco real é coberta por `tests/e2e/cliente-360-historico.spec.ts`,
que confere o `aria-current` na página 1 e depois da navegação para a página 2.
