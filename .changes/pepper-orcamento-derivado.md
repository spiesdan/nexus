---
impacto: nada_mudou
secao: corrigido
titulo: Atualizar uma instalação existente não quebra mais o link do orçamento
---

Nenhuma versão publicada até aqui sabia gerar o pepper do código curto do
orçamento, e o `update.sh` que roda numa atualização é sempre o da versão
antiga — então a instalação que atualizava subia sem a variável e respondia 500
no link público. Agora, quando o pepper não está definido (ou tem menos de 32
bytes), o app deriva um valor estável do segredo interno da instalação; o valor
explícito, quando existe, continua vencendo e não é sobrescrito. O operador não
precisa fazer nada, e o link `/o/<12>` continua igual.
