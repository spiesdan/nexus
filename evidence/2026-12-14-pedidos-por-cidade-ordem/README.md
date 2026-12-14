# Evidência — ordem padrão de Pedidos por cidade (14/12/2026)

A tabela de Indicadores › Pedidos por cidade agora abre por **Pedidos**, decrescente,
com desempate pelo **valor dos pedidos**. As capturas saem do app rodando (`next start`
sobre o build do branch), com a massa do banco de e2e local no mês corrente.

| Arquivo | O que prova |
|---|---|
| `ordem-1440.png` | A tela em 1440: o widget aberto em "Ordenado por **Pedidos ↓**" e a lista da maior para a menor contagem. |
| `widget-1440.png` | O recorte do widget em 1440, legível: 12, 6, 6, 3 pedidos em ordem decrescente, com o total do rodapé fechando. |
| `ordem-390.png` | A mesma tela em 390 (viewport, widget no topo): "Ordenado por Pedidos ↓" visível, sem overflow horizontal, com a contagem descendo na ordem dos cartões. |

Números e linhas são os mesmos de antes da mudança; o que mudou é a ordem inicial e o
desempate. O estado de ordenação por Faturado continua a um clique, com `aria-sort`
no cabeçalho e anunciado.
