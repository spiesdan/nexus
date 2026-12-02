---
impacto: nada_mudou
secao: corrigido
titulo: Número do inbox sobrevive ao refresh e troca de número não mistura conversas
---

O filtro por número do inbox agora é lido da URL na montagem e gravado nela ao
trocar — o número escolhido sobrevive ao F5 e ao link, como a aba. Trocar de
número limpa a conversa aberta e o `?id=`: o mesmo contato pode ter uma conversa
por sessão, e manter a seleção mostraria as mensagens do número anterior. A
lista só mostra as conversas do número escolhido, e a conversa abre com o
histórico daquela sessão.
