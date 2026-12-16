# Scroll da ficha do cliente — antes e depois

Correção: `main#conteudo` ganhou `relative` em `app/app/_components/AppShell.tsx`.
O `span.sr-only` "Página 1 de 2" do histórico de compras é `position: absolute`;
sem ancestral posicionado, ele usava o bloco inicial como referência, escapava
do `overflow-auto` do `main` e esticava o documento, fazendo a janela rolar para
além da casca e levando TopBar/Sidebar junto.

Capturas locais com dados de teste (cliente fictício "Cliente Evidência Scroll"),
sem dado de produção. O "antes" foi gerado no commit base `66678b827`; o
"depois" no mesmo commit com a correção. O selo de desenvolvimento do Next foi
ocultado só na captura, sem mudar layout.

## Medição

| Viewport | Estado | `scrollingElement.scrollHeight` | `innerHeight` | Excedente da janela | `scrollY` após tentar rolar a janela até o fim | Menu após a tentativa |
|---|---|---:|---:|---:|---:|---|
| 1440x900 | antes | 1270 | 900 | 370 | 370 | TopBar e Sidebar subiram 370px (`aside` 0..900 → -370..530) |
| 1440x900 | depois | 900 | 900 | 0 | 0 | TopBar `top=0`; Sidebar 0..900; `main` rolou até o fim (831px) |
| 390x844 | antes | 1689 | 844 | 845 | 845 | TopBar subiu 845px e sumiu da tela; só o dock fixo ficou |
| 390x844 | depois | 844 | 844 | 0 | 0 | TopBar `top=0`; dock 787..844; `main` rolou até o fim (1811px) |

As medições completas estão em `medicao-antes.json` e `medicao-depois.json`.

## Telas vizinhas e modal

Depois da correção, no mesmo app local: `/app/contacts`, `/app/pedidos` e
`/app/indicadores` ficaram com excedente de documento `0` tanto em 1440x900
quanto em 390x844 (o `main` segue com `overflow: auto`). Na ficha do cliente, o
modal "Editar" abriu contido na viewport (45..855 de 900) e o documento
continuou com 900px de altura.

## Imagens

- `antes-1440x900.png` — janela rolada até o fim: TopBar/Sidebar cortadas no topo e faixa vazia abaixo da casca.
- `antes-390x844.png` — janela rolada até o fim: conteúdo e TopBar fora da tela, quase toda a viewport vazia (só o dock fixo aparece).
- `depois-1440x900-topo.png` — topo da ficha com Sidebar, TopBar e conteúdo no lugar; excedente zero.
- `depois-1440x900-fundo.png` — `main` rolado até o fim: Sidebar e TopBar continuam ancoradas e a paginação aparece.
- `depois-390x844-topo.png` — topo da ficha no celular com TopBar e dock; excedente zero.
- `depois-390x844-fundo.png` — `main` rolado até o fim no celular: TopBar e dock continuam visíveis.
