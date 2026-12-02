---
impacto: nada_mudou
secao: corrigido
titulo: NF-e usa o cadastro certo quando o Mercos muda o documento do cliente
---

Quando o Mercos mudava o CNPJ de um cliente, o pedido guardava o documento novo
mas o cadastro continuava com o antigo — e a nota saía com o CNPJ velho. Agora
a sincronização revincula o pedido ao cadastro que tem o documento novo (com
documento, IE e endereço da mesma ficha) ou atualiza o cadastro vinculado quando
não há outro; um CNPJ editado à mão não é sobrescrito. Se não existir cadastro
com o documento do pedido, a emissão é bloqueada com motivo claro em vez de
misturar documento de um cliente com IE de outro.
