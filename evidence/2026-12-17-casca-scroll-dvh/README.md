# Casca sem rolagem além do conteúdo — dvh + âncora no admin (17/12/2026)

## Diagnóstico

- A ficha do cliente (`/app/contacts/[id]`, histórico paginado com 7 pedidos) já está
  contida pela correção do #1276 (`main` com `relative`): na main `a31cb04c7`,
  em Chromium 1440×900 e 390×844, dark e light, o documento fica em 900/900 e
  844/844, com `scrollY=0`. O `span.sr-only` continua no DOM e o `main` rola até o
  fim (1831/1811 no cenário do QA; 983/1944 de folga neste harness).
- O harness reproduz o defeito original ao remover `relative` do `main`:
  1440×900 → `scrollHeight 1392` (excesso 492, `scrollY=492`); 390×844 →
  `scrollHeight 1774` (excesso 930, `scrollY=930`). O #1276 **não está na tag
  `v5.0.0`** (a tag é anterior ao merge), então uma produção em 5.0.0 ainda mostra
  o defeito; a 5.1.0 já leva o #1276.
- Sobrou um furo da mesma família no `AdminShell`: o `main` dele não recebeu
  `relative` no #1276 (qualquer `sr-only`/`absolute` abaixo da dobra repetiria o
  estouro). Foi adicionado `relative` ao `main` do admin.
- A casca padrão, `Sidebar`, `body` e os layouts de página inteira ainda usavam
  `h-screen`/`min-h-screen` (`100vh`). No celular real a `vh` é o viewport grande e
  ignora a barra dinâmica do navegador: a página fica mais alta que o conteúdo
  visível e ainda dá para "baixar" mesmo com o conteúdo cabendo. O próprio
  repositório já usa `dvh` no Inbox (`InboxLayout.tsx`) e na cabine do motorista
  (`AppShell.tsx` ramo motorista) pelo mesmo motivo. Trocamos por `h-dvh`/`min-h-dvh`
  (e `100dvh` no `global-error`).

## Medição (harness local, dados fictícios, sem dado de produção)

Ficha do cliente com 7 pedidos (página 1 de 2), histórico paginado; `medicao.json`
traz os números completos:

| Viewport | Tema | Antes (`scrollHeight`/viewport, excesso) | Depois (`scrollHeight`/viewport, excesso) | `main` (scrollHeight/clientHeight) |
|---|---|---|---|---|
| 1440×900 | dark/light | 900/900, 0 | 900/900, 0 | 1827/844 |
| 390×844 | dark/light | 844/844, 0 | 844/844, 0 | 2732/788 |

O Chromium headless com viewport fixo tem `100vh == 100dvh`; a diferença de `dvh`
só aparece com a barra dinâmica do navegador no celular real. Por isso o contrato
de classes é travado também em unit (`casca-viewport-dinamico.test.ts`) e no e2e
(`cliente-360-historico.spec.ts`), além da medição geométrica de `scrollHeight`,
`scrollTo`, TopBar/Sidebar e `main` até o fim.

Também foram medidos sem excesso de documento, em 1440×900 e 390×844, dark/light:
ficha do cliente nas 9 abas, modal Editar e Editar próxima ação abertos/fechados,
menu mobile (Sheet), busca (⌘K), assistente, central de avisos, menu do usuário,
página 2 do histórico, Carteira de Clientes, `/admin/marca` e `/admin/audit`; cabine
do motorista T1/T2/T3 e sheets.

## Capturas

`antes-1440x900-topo.png` e `antes-1440x900-fundo.png` (1440×900, dark);
`antes-390x844-topo.png` e `antes-390x844-fundo.png` (390×844, dark);
`depois-1440x900-topo.png` e `depois-1440x900-fundo.png` (1440×900, dark);
`depois-390x844-topo.png` e `depois-390x844-fundo.png` (390×844, dark).
No viewport fixo do Chromium as capturas são visualmente iguais (o excesso já era
zero pelo #1276); a mudança de unidade é de viewport dinâmico no celular real e o
contrato está travado nos testes.
