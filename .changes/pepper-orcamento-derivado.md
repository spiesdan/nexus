---
impacto: nada_mudou
secao: corrigido
titulo: Atualizar uma instalação existente não quebra mais o link do orçamento
---

Nenhuma versão publicada até aqui sabia gerar o pepper do código curto do
orçamento, e o `update.sh` que roda numa atualização é sempre o da versão
antiga — então a instalação que atualizava subia sem a variável e respondia 500
no link público. Agora, quando o pepper não está definido, o app deriva um valor
estável do segredo interno da instalação, avisa uma vez no boot e sobe com a
saúde `degraded`; o operador não precisa fazer nada para atualizar. Para voltar a
`healthy`, defina `ORCAMENTO_CODE_PEPPER` com 32+ bytes (os links emitidos com o
derivado ficam mortos, como em qualquer troca de chave). Se o pepper explícito
tiver menos de 32 bytes, a chave não é usada: o app sobe, mas o link público
responde 503 e a saúde fica `invalid` até a correção.
