---
impacto: nada_mudou
secao: corrigido
titulo: Testes da cabine do motorista e da busca de pedidos sem falso vermelho sob carga
---

A verificação automática deixava de fechar a release por dois testes que falhavam só quando o servidor de testes estava carregado: o teste do mapa da cabine do motorista agora espera o mapa terminar de montar antes de conferir que ampliar e recolher não o recria, e o teste de resposta da busca de pedidos com 600 itens passou a comparar o tempo com uma medição local da mesma máquina em vez de um limite fixo. O comportamento do produto não mudou: a cabine continua sem remontar o mapa ao alternar o tamanho, e a busca continua limitando a lista ao teto da tela sem travar.
