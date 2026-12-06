---
impacto: nada_mudou
secao: corrigido
titulo: Clique na parada não se perde antes do mapa carregar
---

Se a lista já está na tela quando o MapLibre ainda está nascendo, o foco do
clique fica pendente e é aplicado no `load`. O clique também marca a câmera
como intenção do usuário, para um resize/primeiro tamanho não refazer o
enquadramento da carga por cima do voo. Sem isso, o pino podia terminar a
~100 px do centro no critical.
