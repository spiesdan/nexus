---
impacto: capacidade_nova
secao: adicionado
titulo: Busca de produtos no pedido mostra a foto de cada resultado
---

Ao pesquisar um produto em **Pedidos > Novo > Produtos**, cada resultado da
lista — do catálogo local ou da busca no servidor — passa a mostrar a foto
principal do produto em uma miniatura fixa de 40×40 ao lado do nome, código e
preço. A capa vem da mesma fonte do catálogo (`product_images`), carregada em
lote pela rota existente `POST /api/v1/products/images` — uma chamada por
conjunto visível, com cache por produto — respeitando o `organization_id` da
sessão.

Produto sem foto, lote pendente ou falho e imagem quebrada usam o mesmo
placeholder (ícone de caixa) na mesma caixa de 40×40, sem deslocar o layout,
sem toast/erro na tela e mantendo o resultado clicável. A imagem é decorativa
(`alt=""`, pois o nome já está no botão), usa `loading="lazy"` e o destaque do
teclado (↑/↓) ganha anel no item inteiro; Enter/Esc e o clique para adicionar
continuam iguais. Sem migration e sem mudança de backend.
