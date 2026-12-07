# Evidência — toast de erro com pedido e campo (2026-12-07)

Aviso real do produto (`ToasterDoProduto`) com a descrição montada por
`descricaoDoErro`: três pedidos, cada um com o campo faltante e a ação da régua.

- [1440](evidence/2026-12-07-toast-erro/toast-1440.png)
- [390](evidence/2026-12-07-toast-erro/toast-390.png)

Reproduzir: `node tests/visual/toast-erros/build.mjs /tmp/toast-bench` e abrir
`/tmp/toast-bench/bancada.html` (a bancada dispara o erro no mount).
