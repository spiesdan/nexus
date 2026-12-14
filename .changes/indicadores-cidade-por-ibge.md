---
impacto: capacidade_nova
secao: alterado
titulo: Pedidos por cidade agrupados pelo código do IBGE
---

A tela Indicadores > Pedidos por cidade passou a agrupar pelo código do
município no IBGE, e não por nome digitado + UF. Cidade cadastrada com a UF
errada deixa de virar linha duplicada quando o nome só existe em um estado
(Imbituva, Mallet, Rebouças, Rio Azul, São Mateus do Sul e Prudentópolis, todas
do PR): as linhas se fundem na UF correta e a linha mostra quantos contatos
precisam de correção, com link direto para só eles.

Homônimos reais continuam em duas linhas, como devem: Irati existe no PR e em
SC, Palmeira também. Nesses casos não há erro de cadastro e a tela não sugere
correção. Nome que não resolve em nenhum município (grafia como "majorvieira")
aparece como "revisar", sem chute de UF.
