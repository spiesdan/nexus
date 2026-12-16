---
impacto: capacidade_nova
secao: alterado
titulo: Cabine do motorista refeita com ação única na dobra, roteiro próprio e fila offline visível
---

A tela do entregador (lista "Minhas entregas" e cabine `/app/expedicao/[id]/motorista`) foi redesenhada para uso na rua: mapa enquadrado na rota inteira com a próxima parada destacada, cartão de repouso sem rolagem com uma única ação primária de 56 px ("Entregar", "Iniciar rota", "Finalizar rota" ou "Corrigir endereço"), avisos de sem número, Km e entrada marcada à vista, e "Cheguei" virando estado.

O detalhe da parada agora é uma tela inteira de foco com checklist de pedidos (multi-pedido em N PATCH sequenciais com Idempotency-Key e posição sem bloquear em GPS), o "Não entreguei" vira sheet com os 6 motivos, o "Roteiro" abre uma folha própria com filtros e sem nomes truncados, e a operação de reordenar saiu da lista para o menu "Mais opções". Offline com fila, rastreio pausável, rota atualizada pelo escritório e erros de carga (401/403/404/servidor/offline frio) ganharam estados persistentes com saída, snackbar acima do cartão e tema escuro do mapa.
