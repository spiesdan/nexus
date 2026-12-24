---
impacto: nada_mudou
secao: corrigido
titulo: Testes e2e provam código automático, EAN e a nova lista de produtos
---

As specs de Produtos acompanharam a ficha sem abas, a lista com menu Ações e cartões no celular e o contrato de código automático com EAN: a prova de RTC abre o bloco Dados fiscais em "Mais informações", a spec de abas confere a aba "Categorias e tabelas", a matriz do criador de pedidos aceita o campo `ean` devolvido pelo GET e a nova `produto-codigo-ean.spec.ts` percorre cadastro manual sem digitar código (P-0000NN somente leitura na lista e na edição), edição que preserva o código, EAN válido normalizado, EAN inválido e duplicado com erro inline, menu Ações/Accordion e busca por EAN em 1440 e 390. Nenhuma tela, regra ou comportamento de produção foi alterado.
