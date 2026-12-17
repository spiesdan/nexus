---
impacto: nada_mudou
secao: corrigido
titulo: Cidade/UF não vira rua na expedição e checagem Google confirmada exige evidência
---

Um endereço que só tinha município e UF, como "Canoinhas/SC", era aceito como se tivesse rua: podia entrar na fila de geocodificação e virar um pino aproximado no centroide da cidade. Agora falta o logradouro, o destino nasce sem endereço e sem pino, e o pedido continua entrando na carga com aviso, como antes.

A checagem Google Maps marcada como confirmada também passou a exigir a evidência real completa: empresa e endereço consultados, resultado encontrado, coordenadas do Google, URL ou fonte com URL, arquivo com SHA-256 e data/pessoa da checagem. Sem isso a API recusa o registro e a carga não é liberada para sair.
