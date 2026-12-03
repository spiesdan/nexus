---
impacto: nada_mudou
secao: corrigido
titulo: Eixo do gráfico mostra todos os dias do mês
---

O eixo X de Evolução de Vendas passa a ser desenhado em px reais (o SVG
mede o card), então o número do dia fica em 11 px em qualquer largura — antes
o texto de 8,5 px do `viewBox` virava 7–8 px na tela. O mês mostra **todos os
dias**, sem desbaste: 30 dias = 30 marcas, 31 = 31, inclusive o dia 1 sem
venda. Quando a folga por dia é menor que 18 px, os rótulos alternam em duas
fileiras; a inicial do dia sai do eixo e continua no tooltip. "1M" e "Tudo"
são o mês selecionado inteiro. "1D"/"1W" continuam janelas de 1/7 dias.
Dia sem venda fica no eixo e na reta acumulada; dia futuro tem marca no eixo
mas não tem ponto realizado. Nada muda em dados, API ou banco.
