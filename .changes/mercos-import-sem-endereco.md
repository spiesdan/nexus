---
impacto: nada_mudou
secao: corrigido
titulo: Pedido do Mercos sem endereço entra e vira pendência visível
---

A importação recusava o pedido NOVO sem logradouro com `barrado` — o pedido
real do Mercos desaparecia do Nexus e o run fechava sem ele. Agora endereço não
é critério de entrada: o pedido entra, o run lista `pedidos_sem_endereco` e a
ficha do pedido mostra o aviso. O gate da carga continua nomeando o campo que
falta (não embarca com endereço incompleto). Nada é renumerado nem alterado em
produção.
