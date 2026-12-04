---
impacto: capacidade_nova
secao: adicionado
titulo: Destino da entrega é geocodificado sozinho e o gate nomeia o campo que falta
---

O pino da entrega agora é resolvido no servidor a partir do destino da carga, e não do cadastro do cliente: pedido com endereço completo não fica mais "sem coordenada" por falta de tentativa. Ao montar a carga, adicionar um pedido ou mudar o endereço de entrega, o destino entra numa fila que roda sozinha, com nova tentativa quando o provedor falha. Quando o endereço está incompleto, a tela diz qual campo falta (rua ou cidade/CEP) em vez de um aviso genérico. Pino marcado à mão ou confirmado por entrada nunca é sobrescrito. Para as cargas já abertas, o backfill geocodifica os destinos primeiro, a cerca de um endereço por segundo, e permite provar um destino específico com coordenada e fonte; os contatos são atualizados depois, só como cache para as próximas cargas.
