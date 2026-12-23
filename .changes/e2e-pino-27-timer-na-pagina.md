---
impacto: nada_mudou
secao: corrigido
titulo: Teste do pino 27 não depende mais do tempo do clique do Playwright
---

O teste de 28 pinos que garante o pino 27 no centro depois de um foco novo passou a disparar os dois cliques dentro da página, no mesmo relógio do mapa, em vez de medir o retorno do clique do Playwright. Sob runner carregado, esse retorno passava de 1200 ms e derrubava o e2e da main sem defeito no mapa. A verificação do salto atrasado de 1200 ms e a janela de amostragem de 2,6 s continuam iguais. Nenhuma tela, regra ou comportamento do produto mudou.
