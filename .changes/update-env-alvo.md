---
impacto: nada_mudou
secao: corrigido
titulo: Atualização prepara o .env da versão nova antes de subir o app
---

Quando a versão nova passava a exigir uma variável que a anterior não conhecia —
como o `ORCAMENTO_CODE_PEPPER` da 3.2.8 —, o `update.sh` em execução era o da
versão antiga, e a etapa que criava a variável nunca rodava. O app subia sem ela
e ficava em 500 até alguém editar o `.env` à mão.

Agora, depois de trocar o código para a versão alvo, o atualizador compara o
script que está rodando com o da versão nova e, se mudou, re-executa uma vez o
script novo antes de subir o parque. A preparação de variáveis é idempotente:
valor existente não é trocado (rotacionar o pepper invalidaria os links de
orçamento já emitidos), e, se não for possível gerar, a atualização aborta com o
comando exato em vez de subir um app quebrado.
