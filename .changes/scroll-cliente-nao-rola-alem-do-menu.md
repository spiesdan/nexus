---
impacto: nada_mudou
secao: corrigido
titulo: Ficha do cliente não rola mais o documento para além do menu
---

Na ficha do cliente, o texto acessível da paginação do histórico (`sr-only`,
posicionado em `absolute`) ficava fora da âncora de rolagem do conteúdo e
esticava a página. Em 1440x900 e 390x844 a janela rolava além da casca, levando
a barra superior e o menu junto e deixando uma faixa vazia embaixo.

Agora o `main` da casca é a âncora dos elementos `absolute` do conteúdo: o
documento não passa da altura da janela, o menu permanece visível no topo e no
fim da rolagem, e o conteúdo continua rolando até o fim dentro do `main`.
