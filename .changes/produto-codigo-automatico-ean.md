---
impacto: capacidade_nova
secao: adicionado
titulo: Código automático e EAN no cadastro de produtos
---

O cadastro de produto ganhou duas capacidades no servidor. Quem cria um produto sem informar código recebe automaticamente o próximo da série da sua organização (`P-000001`, `P-000002` e assim por diante), sem precisar preencher nem memorizar o campo; códigos já cadastrados ou informados por API/importação continuam valendo, e o código não pode mais ser alterado depois do cadastro. O produto também aceita um EAN/GTIN opcional (8, 12, 13 ou 14 dígitos, com dígito verificador), único dentro da organização, e a busca da tela, do pedido e do agente passa a encontrar o produto tanto pelo código quanto pelo EAN. Nada muda para quem já instalou: não há migração de dados nem backfill, e a atualização aplica apenas a coluna, o índice e o contador novos.
