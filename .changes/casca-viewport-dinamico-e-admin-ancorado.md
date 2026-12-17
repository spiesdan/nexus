---
impacto: nada_mudou
secao: corrigido
titulo: Casca acompanha a área visível do celular e admin não rola além do conteúdo
---

A casca do painel, a barra lateral, o corpo da página e os layouts de tela
inteira ainda usavam `100vh`, que no celular é a altura com a barra do
navegador escondida: a página ficava mais alta que a área visível e ainda
dava para rolar para baixo mesmo com o conteúdo cabendo. Agora usam a altura
dinâmica do visível (`dvh`), como a caixa de entrada e a cabine do motorista
já faziam.

A tela de administração também ganhou a mesma âncora de rolagem do painel,
para que textos e elementos posicionados dentro do conteúdo não estiquem o
documento.
