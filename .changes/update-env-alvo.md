---
impacto: nada_mudou
secao: corrigido
titulo: Atualização prepara o .env da versão nova antes de subir o app
---

**Antes de atualizar, se você está na 3.2.7 ou na 3.2.9:** grave
`ORCAMENTO_CODE_PEPPER="<32+ bytes>"` no `.env` (gere com
`openssl rand -base64 32`) ANTES de rodar o update. Sem ele, esta versão sobe
com o app em **500** — e o contêiner pode aparecer `healthy`, porque o
healthcheck responde antes da primeira requisição que carrega o pepper.

A partir da 3.2.10, a atualização prepara o `.env` da versão alvo sozinha: depois
de trocar o código, se o `update.sh` mudou, ela re-executa o script novo antes de
subir o parque, e a etapa que cria variáveis novas roda já nesta atualização.
Isso vale para o salto **a partir da 3.2.10 em diante** — o salto direto de
3.2.7/3.2.9 para esta versão ainda roda o script antigo e depende do passo
manual acima.

A preparação é idempotente: valor existente não é trocado (rotacionar o pepper
invalidaria os links de orçamento já emitidos), e, se não for possível gerar, a
atualização aborta com o comando exato em vez de subir um app quebrado.
