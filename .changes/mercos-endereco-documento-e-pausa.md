---
impacto: exige_acao
secao: corrigido
titulo: Endereço do cliente não lê a ficha errada e o Mercos fica pausado
---

O enriquecimento de endereço do Mercos abria sempre a mesma ficha de cliente
(a da própria BILL, em Fraiburgo) para qualquer documento. Com isso contatos da
Knorek em Irati/PR recebiam logradouro/CEP de Fraiburgo e UF SC. Agora o
enriquecimento só abre a ficha cujo documento bate com o cliente do pedido,
grava o cache com o documento que validou a leitura (cache antigo/cruzado é
descartado) e nunca usa a UF da ficha: a UF continua vindo de "cidade, estado"
do próprio pedido. O cadastro preenchido pelo operador não é sobrescrito.

Por decisão do dono (15/12/2026), o coletor e o importador do Mercos nascem
pausados. Com a pausa ativa, o worker não reivindica runs, os crons não
enfileiram, o botão manual responde que o Mercos está pausado, e o health
mostra `pausado_por_decisao_do_dono` com status `ok` (sem degradar nem
bloquear release). Nenhum dado ou volume é apagado.

## Requer atenção

O Mercos só volta a rodar com `MERCOS_PAUSADO=false` no `.env`. Enquanto
pausado, o volume `mercos-state` e os dados existentes ficam intactos; não há
login, sincronização nem chamada ao Mercos.
