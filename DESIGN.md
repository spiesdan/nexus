# Nexus — Manual de design do produto (“Nexus Mesa”, nome de trabalho) — vNext

**Versão:** **vNext** (Plano 02 / F0+F1, 18/12/2026), baseline `nexus/main` @ `8d74c2dc553ce9513092c77f83e5bd5981ed252a` (v5.4.0). Só vira **v1.0** no `G-DS7` (Plano 03).
**Natureza:** documento de intenção do produto. **Os valores vivem em `app/globals.css`; em conflito, o CSS vence.** Este arquivo não substitui token, teste nem decisão de Produto.
**Direção de design:** Dr. Eggbot. **Guarda e execução:** Design UX. **Decisões de marca/produto:** dono/CTO/Produto, registradas na §8.

> **Como ler “hoje” × “alvo”.** Onde este manual diz **`[HOJE]`**, é o que o CSS em `8d74c2dc` pinta (ou o que F1 já aplicou em primitivo/tela e está marcado no arquivo). Onde diz **`[ALVO]`**, é direção aprovada no G6/F1+ que ainda **não** é regra pintada em todas as telas; entra na fase que a aplicar, com captura e teste. Nenhum `[ALVO]` é apresentado aqui como estado atual.

---

## 0. Como usar e precedência

### O que este documento é — e o que ele NÃO é

Este é o **documento de intenção** (a referência "Visitors" e a tradução dela para o
produto). Os **valores** que o produto pinta vivem em `app/globals.css`: é lá que
`--color-*`, `--space-*`, `--radius-*`, `--shadow-*` e `--duration-*` são declarados, e
há teste lendo os dois temas (`tests/unit/tailwind-tokens.test.ts`,
`branding-contraste.test.ts`, `branding-tema-claro-escopavel.test.ts`).

**Em conflito, o CSS vence.** Este arquivo descreve a intenção; o CSS é o pixel. Quando a
implementação precisou se afastar da referência — e precisou, em dois pontos — a
divergência fica escrita aqui com o número que a decidiu:

| Referência | Produto | Por quê |
|---|---|---|
| Lavanda `#918df6` no botão principal | **Paleta shadcn/ui neutral** (direção do dono, 19/12/2026): `--color-accent` = **`#171717`** no claro / **`#e5e5e5`** no escuro (grau 900 / 200 da rampa neutral); texto do botão `#fafafa` / `#171717` | O tema padrão do shadcn/ui não tem matiz; o contraste vem de preto/branco e cinzas. `accent-fg/accent` mede **17,18:1** no claro e **14,23:1** no escuro. A marca do cliente continua sobrescrevendo a rampa accent em runtime |
| OpenRunde | **Inter** (`next/font`, `--font-inter`) | OpenRunde não existe no Google Fonts; Inter é a primeira alternativa listada pela própria referência |
| Raios 6/10/14 (prompt AAA) | **4/8/12/16/24/pill** | escala do produto, aplicada em todo componente; trocá-la muda todo canto de uma vez — decisão do dono, registrada em `docs/auditoria/11-auditoria-visual.md` §3 |
| Hairline `#e8e8e8` em tudo | **duas bordas**: divisória `--color-border` = `#e5e5e5` no claro / `rgba(255,255,255,.10)` no escuro (1,26 / 1,32:1) e **campo** `--color-border-control` = `#737373` nos dois temas (4,74 / 3,78:1 sobre `surface`) | WCAG 2.2 AA 1.4.11 pede 3:1 para o que IDENTIFICA o controle — a divisória não identifica nada. O `input` bruto do shadcn dá 1,26 (claro) e ~1,47 (escuro), e o `ring` claro `#a1a1a1` 2,58: por isso campo e foco usam `#737373`. Continua **1px** |

**Ordem de autoridade:** regra de negócio escrita/Produto > `app/globals.css` + testes de token/marca > este documento > `docs/design-system/` (histórico imutável; não recebe nova versão) > `app/design/lib/tokens.ts` (maquete histórica; não importar em código novo). Onde este manual divergir de `docs/design-system/`, vale este documento + CSS.

**Como abrir mudança:** proposta curta com problema, evidência (captura/medição/teste), impacto em token/componente/tela, alternativa e rollback → revisão do Dr. Eggbot → decisão registrada na §8 → implementação com ficha/teste/captura. Decisão aberta não vira regra por omissão. **Escopo desta versão:** F0 + F1 do Plano 02; migração por famílias é o Plano 03 (F2–F7), só após `G-DS1` PASS.

---

## 1. Marca e princípios

“Nexus Mesa” é **nome de trabalho** da direção visual (D9): não renomeia o produto, não vai para tela, material externo ou código que alcança usuário. A marca exibida resolve do banco (white-label).

O produto é **ferramenta de trabalho diária** de vendas, operação, financeiro e atendimento, em desktop e celular, em sessões longas. Não é landing page nem vitrine. AffectUI/Aceternity são referência de direção, **0 cópia literal** de código, layout, texto, logo ou marca; sem dependência paga por impulso.

Princípios, em ordem de desempate:

1. **Verdade antes de aparência.** Número, estado e erro dizem o que são; recorte/amostra visível; erro nunca vira vazio.
2. **A tarefa manda no layout.** Densidade para trabalhar 8 horas; ação principal óbvia; o resto em “Mais”/ghost.
3. **Papéis, não hex.** Componente consome papel (`--ink`, `--line-control`), nunca grau de rampa solto.
4. **Toque e teclado são cidadãos de primeira classe.** 44 px no toque, 24 px de piso no desktop; foco sempre visível; Esc e foco devolvido.
5. **Leitura sem régua quebrada.** Piso de 12 px para texto informativo, 14 px para corpo, número tabular; nada é reduzido para caber.
6. **Estado é multiplicidade.** Os 15 estados da §2.4 são distintos, não um cinza só.
7. **White-label é estrutural.** Nome, logo e rampa de acento vêm do banco; resto do sistema é fixo; PDF de LGPD não leva marca.

---

## 2. Fundações

### 2.1 Papéis de cor — `[HOJE]` paleta shadcn/ui neutral (light/dark), direção de 19/12/2026

Aliases declarados em `app/globals.css` em `:root`, `[data-theme="light"]` e `[data-theme="dark"]`. Os valores canônicos seguem o tema padrão **neutral** do shadcn/ui (fonte `https://ui.shadcn.com/docs/theming`, OKLCH oficial convertido para sRGB/hex); onde o valor bruto fica abaixo do piso AA do Nexus, o mesmo degrau neutro é ajustado e registrado. O white-label do banco continua sobrescrevendo a rampa accent em runtime. Teste: `tests/unit/design-tokens-papeis.test.ts` (valores, cascata de `var()`, contraste).

| Papel `[HOJE]` | Alias para | Claro / escuro | Uso e piso |
|---|---|---|---|
| `--surface-0` | `--color-bg` | `#ffffff` / `#0a0a0a` | canvas |
| `--surface-1` | `--color-surface` | `#ffffff` / `#171717` | cartão, tabela, painel |
| `--surface-2` | `--color-surface-elevated` | `#f5f5f5` / `#262626` | poço, toolbar, somente leitura |
| `--ink` | `--color-text` | `#0a0a0a` / `#fafafa` | texto principal — 19,79 / 17,18 sobre `surface-1` (o canal RGB do `uimaxxing.css` é `--raise-tint`) |
| `--ink-muted` | `--color-text-muted` | `#525252` / `#a1a1a1` | secundário — 7,81 / 6,94 sobre `surface-1`; 7,17 / 5,86 sobre `surface-2` (o `#737373` bruto do shadcn claro dá 4,35 sobre `#f5f5f5`; por isso o papel usa neutral-600 no claro) |
| `--ink-subtle` | `--color-text-subtle` | `#525252` / `#a1a1a1` | legenda/ajuda — mesmo par do muted; deixou de ser um terceiro tom |
| `--line-hairline` | `--color-border` | `#e5e5e5` / `rgba(255,255,255,.10)` | divisor — 1,26 / 1,32; **nunca** borda de campo |
| `--line-strong` | `--color-border-strong` | `#d4d4d4` / `rgba(255,255,255,.20)` | contorno de ênfase/hover |
| `--line-control` | `--color-border-control` | `#737373` / `#737373` | borda de campo e anel de foco — 4,74 / 3,78 contra `surface-1`; 4,74 / 4,18 contra `bg`; 4,35 / 3,19 contra `surface-2` |
| `--accent` | `--color-accent` | `#171717` / `#e5e5e5` | preenchimento de ação primária (primary do shadcn neutral; grau 900 / 200 da rampa) |
| `--accent-fg` | `--color-accent-fg` | `#fafafa` / `#171717` | sobre `--accent`: **17,18:1 claro** / **14,23:1 escuro** |
| `--accent-hover` | `--color-accent-hover` | `#262626` / `#d4d4d4` | um degrau da rampa |
| `--accent-ink` | `--color-accent-ink` | `#171717` / `#e5e5e5` | texto/ícone de marca — 17,93 / 14,23 contra `surface-1` |
| `--accent-soft` | `--color-accent-soft` | `#f5f5f5` / `#262626` | fundo de seleção/realce, opaco |
| `--color-destructive` / `--color-destructive-fg` | `--destructive` / `--destructive-foreground` | `#e7000b` + `#fafafa` / `#ff6467` + `#171717` | ação destrutiva — **4,57:1** no claro e **6,21:1** no escuro (branco sobre `#ff6467` daria 2,89) |
| `--color-chart-1..5` | séries de gráfico | `#f54900`, `#009689`, `#104e64`, `#ffb900`, `#fe9a00` / `#1447e6`, `#00bc7d`, `#fe9a00`, `#ad46ff`, `#ff2056` | séries de gráfico (ChartCard/ChartTable) |
| `--sidebar*` (8 tokens oficiais + 5 papéis) | `--sidebar`, `--sidebar-foreground`, `--sidebar-primary`, `--sidebar-primary-foreground`, `--sidebar-accent`, `--sidebar-accent-foreground`, `--sidebar-border`, `--sidebar-ring`; novos `--sidebar-active`, `--sidebar-active-foreground`, `--sidebar-icon`, `--sidebar-label`, `--sidebar-divider` (todos com ponte `--color-sidebar*` em `@theme inline`) | claro: sidebar `#fafaf9`, texto `#0a0a0a`, primary `#171717`/texto `#fafafa`, accent `#f0efed`/texto `#0a0a0a`, active `#ecebe8`/texto `#0a0a0a`, icon `#737373`, label `#6b6b6b`, divider `#efedea`, borda `#e7e5e2`, anel `#737373`; escuro: sidebar `#131313`, texto `#fafafa`, primary `#e5e5e5`/texto `#171717`, accent `#1f1f1f`/texto `#fafafa`, active `#262626`/texto `#fafafa`, icon/label `#8b8b8b`, divider `rgba(255,255,255,.06)`, borda `rgba(255,255,255,.10)`, anel `#a1a1a1` | spec `DESIGN-SIDEBAR-SHADCN` §4.1 (paleta quente-neutra, contraste AA/AAA calculado dos hex) |
| `--sidebar*` (8 tokens oficiais) | `--sidebar`, `--sidebar-foreground`, `--sidebar-primary`, `--sidebar-primary-foreground`, `--sidebar-accent`, `--sidebar-accent-foreground`, `--sidebar-border`, `--sidebar-ring` (com ponte `--color-sidebar*` em `@theme inline`) | fundo `#fafafa` / `#171717`; texto `#0a0a0a` / `#fafafa`; primary `#171717` / `#1447e6` com texto `#fafafa`; accent `#f5f5f5` / `#262626` com texto `#171717` / `#fafafa`; borda `#e5e5e5` / `rgba(255,255,255,.10)`; anel `#737373` / `#737373` | tokens oficiais do sidebar shadcn/ui (§2); o anel usa a exceção AA `#737373` nos dois temas porque o bruto `#a1a1a1` mede 2,48 sobre `#fafafa` e 2,58 sobre branco; a borda é divisória hairline (1,21 / 1,32), não borda de controle; o componente Sidebar entra na família própria do Plano 03 |
| `--map-*` / `--map-state-*` (Expedição v2 F1) | `--map-bg`, `--map-road`, `--map-road-major`, `--map-water`, `--map-park`, `--map-label`, `--map-block`, `--map-route`, `--map-route-halo`, `--map-route-secondary`, `--map-state-queued/next/active/done/issue`, `--map-pin-ring`, `--map-pin-text`, `--map-attribution-bg` (com pontes `--color-map-*` em `@theme inline`) | claro: bg `#f1f0ec`, label `#525252`, route `#171717`, secondary `#7d7a74` (≥3:1 sobre bg/road/road-major/water/park/block), estados `#475569/#2563eb/#b45309/#15803d/#dc2626`; escuro: bg `#17191b`, label `#a8a8a8`, route `#e5e5e5`, secondary `#83888d` (≥3:1 sobre bg/road/road-major/water/park/block), estados com queued `#5f7189` (contraste ≥3 contra bg e ≥4,5 com texto branco) | tokens da Expedição v2 (spec F1/QA11); usados por pinos/rotas/mapa no preview F1 atrás de flag |
| `--status-{success,warning,error,info}-bg` e `-fg` | `--color-…-bg` / `-fg` | fg/bg: 5,66 / 5,24 / 6,50 / 6,12 (claro); 6,51 / 6,61 / 5,61 / 6,77 (escuro) | **sempre `-fg` sobre `-bg` + ícone + palavra**; o shadcn só define `destructive`, então os status mantêm os pares AA da D2 |

**`[ALVO]` não existe como alias em F0:** `--surface-3` (sobreposição com sombra, nasce em F1+), `--selected-bg`/`--selected-border` (sem papel equivalente pintado hoje), categoria (F1+/F6), modo leitura AAA (fora de F1; só com decisão do dono/Produto). `--focus-ring` passou a existir em F0 com a paleta shadcn: é alias de `--color-border-control` (`#737373` nos dois temas), e os oito tokens oficiais de sidebar também entram com a ponte `--color-sidebar*`.

### 2.2 Tipografia `[HOJE]` + escala `[ALVO]`

**Hoje:** Inter variável (`--font-inter`) para UI e IBM Plex Mono (`--font-mono`) para códigos/dinheiro; ambas locais em `public/fonts/` com OFL; `next/font/google` proibido. OpenRunde não é fonte do projeto.

| Papel | Tamanho / linha `[ALVO]` | Peso | Uso |
|---|---|---|---|
| `display-kpi` | 32 / 40 | 600 | número-herói (tabular) |
| `titulo-pagina` | 24 / 32 (até 28 largo) | 650 | `h1` — `PageHeader` F1 usa 24/650 |
| `titulo-secao` | 18 / 26 | 600 | seção de painel/diálogo |
| `titulo-painel` | 15–16 / 22 | 620–650 | cabeçalho de cartão |
| `corpo-ui` | 14 / 20 | 400–560 | interface, botão, item, rótulo |
| `dado-tabela` | 13 / 18 | 400–600 | células |
| `legenda` | 12 / 16 | 450–650 | unidade, período, ajuda, chip, status |
| `mono-dado` | 12–13 / 18 | 400–500 | Plex Mono, `tabular-nums` |
| `titulo-eyebrow` | 12 / 16 | 650 | sobre-título opcional, caixa alta, tracking +0,06em |

**Piso `[HOJE/F1]`:** 12 px para qualquer texto informativo; `text-[10px]`/`text-[11px]` e menores foram substituídos por 12 px no quick win D1-14 e ficam sob lint/teste (`tests/unit/design-system-guardas.test.ts`). Texto não é encolhido para caber.

### 2.3 Espaço, raio, borda, sombra, densidade, z-index

- **Espaço `[HOJE]`:** base 4 (0, 4, 8, 12, 16, 20, 24, 32, 40, 48, 64). Padding de página 16 (celular) / 24 (tablet/desktop); gap entre cartões 16; entre seções 24–32.
- **Raio `[HOJE]`:** 4/8/12/16/24/pill (`--radius-*`). `[ALVO/F1]`: botão/input/select/textarea/item de menu com raio 8 (F1 aplica `rounded-md` em `Button`, `Input`, `NativeSelect`, `Select`); pílula só para status/avatar/contador/chip de visão. Telas ainda com o visual antigo até sua família (F2–F7).
- **Bordas e sombra `[HOJE]`:** 1 px hairline para divisória; 1 px `--line-control` em todo campo; 1 px `--line-strong` em hover de cartão; anel de foco 2 px + 2 px de folga com fallback `forced-colors`. Cartão em repouso sem sombra; sombra só em sobreposição (popover dropdown `md`, diálogo/sheet `lg`, barra fixa `sm` quando há conteúdo passando).
- **Densidade `[ALVO]`:** conforto 56 px/controles 40–44; padrão 40 px/36 px (44 no toque); compacta 32 px só com ponteiro e área clicável ≥24 px; cabeçalho de tabela 36 px; no celular lista vira cartão. Controle de densidade explícito e lembrado é padrão de F2+.
- **Z-index `[HOJE]`:** seguir a escala já usada nos primitivos (`z-50` em overlay/diálogo/sheet/menu; conteúdo normal em 0); novo overlay usa a mesma camada de sobreposição e não empilha z-index arbitrário.

### 2.4 Matriz única de estados — 15 estados (D2 §3.5, não 13)

Os estados que todo componente interativo precisa distinguir: **1)** Repouso; **2)** Hover; **3)** Pressionado; **4)** Foco visível; **5)** Selecionado (fundo + borda/barra + estado ARIA); **6)** Desabilitado; **7)** Somente leitura (`surface-2` + hairline, distinto de desabilitado); **8)** **Carregando (ação)** — mantém largura/rótulo + spinner + `aria-busy`, bloqueia duplo envio; **9)** **Carregando (página)** — skeleton na forma do bloco, `aria-busy`, sem piscar; **10)** Sucesso (`role=status`, ícone + palavra); **11)** Aviso (diz o que falta e oferece ação); **12)** Erro (`aria-invalid` + `aria-describedby` + mensagem + resumo no submit; servidor em `role=alert`); **13)** Offline/desatualizado (banner/chip com carimbo de hora e “Tentar agora”, mantém último dado); **14)** Vazio (sem dados ≠ sem resultado de filtro ≠ sem permissão, com próximo passo); **15)** Recorte/amostra (“Mostrando X de Y” + refinar). **Vazio, erro, carregando e sem permissão são quatro telas diferentes.**

### 2.5 Ícones, movimento, foco

- **Ícones `[HOJE]`:** Phosphor canônico (`@phosphor-icons/react`, `lib/ui/icons.ts`); `regular` em UI densa, `fill` em ativo/selecionado, `duotone` em vazio/ilustrativo. Lucide confinado a `components/ui/`; nunca em feature. Hugeicons não entra. Ícone decorativo `aria-hidden`; botão só-ícone com `aria-label` traduzido e `title`; ícone funcional ≥3:1; ícone nunca é o único rótulo de status.
- **Movimento `[HOJE/ALVO]`:** durações-alvo 120 ms (hover/pressão), 200 ms (popover/sheet), 320 ms (painel), easing `--ease-out`; sem animação de mount em cascata, `animate-ping`, pulso ornamental, parallax ou brilho de IA. `prefers-reduced-motion: reduce` desliga deslocamento/zoom e preserva cor/opacidade; mapas sem voo animado; gráficos sem animar eixo.
- **Foco `[HOJE/F1]`:** `:focus-visible` 2 px + folga com fallback `forced-colors`; em `Button`/campos, anel 2 px + 2 px de folga. Depois de fechar diálogo/sheet, foco volta ao gatilho; depois de erro de formulário, vai ao primeiro campo inválido ou ao resumo.

---

## 3. Componentes (fichas)

Camadas: telas/blocos de domínio → padrões (`components/patterns/`) → primitivos (`components/ui/`) → papéis de `app/globals.css`. Regra-alvo: nenhuma tela importa `@radix-ui/*` diretamente nem usa `<button>/<input>/<select>/<textarea>` cru fora de `components/ui/` (exceção declarada: HTML interno de mapa/webhook/impressão). O baseline tinha **572 controles crus em 186 arquivos** fora de `components/ui` e sem testes; a substituição começou pelos fluxos P1 (F1) e continua por família (F2–F7).

### 3.1 Primitivos (`components/ui/`) — F1

- **Button** (`button.tsx`; teste `button.test.tsx`). Anatomia: ícone opcional + rótulo + spinner quando `loading`. Variantes: `primary`, `secondary` (contorno), `ghost`, `destructive`, `link` (+ aliases de compatibilidade `default`/`outline`). Tamanhos: `sm` 32 px em `lg+`, `default`/`md` 36 px em `lg+`, `lg` 44 px; todos com **44 px abaixo de `lg`**; `icon` 44/36. Raio 8 (`rounded-md`), não pílula. Estados: os 15 da §2.4; `loading` mantém largura e rótulo, `aria-busy="true"`, `disabled` + bloqueia duplo clique; foco 2 px + 2 px (`ring-ring` + `ring-offset-bg`, anel neutro `#737373`); `asChild` preserva semântica do filho. Tokens: `--color-accent`+`--color-accent-fg` (17,18/14,23), `--color-destructive`+`--color-destructive-foreground` (4,57/6,21). Teclado: Tab/Enter/Espaço nativos. Leitor de tela: nome do texto; `aria-busy` no carregamento. Usar para toda ação; não usar para link de navegação sem `asChild` nem para ação destrutiva sem confirmação.
- **Input, Textarea, Label** (`input.tsx`, `textarea.tsx`, `label.tsx`; testes `input.test.tsx`). Anatomia: rótulo persistente acima (nunca placeholder como rótulo), campo com borda, ajuda/erro abaixo via `Field`. Tamanhos: Input `h-11` (44) no toque e `lg:h-10` (40) no desktop; Textarea `min-h-[80px]`. Tokens: `bg-bg` + `border-border-control` (`--line-control`, 4,74/4,18 contra `bg`; 4,74/3,78 contra `surface`), texto `--ink`, placeholder `--ink-muted`. Estados: hover `border-accent-ink`, foco `border-accent-ink` + anel `ring-ring` (2 px, `#737373`), `aria-invalid="true"` → `border-error` + anel `error-bg`, `readOnly` → `bg-surface-elevated`/`border-border`/texto muted (distinto de `disabled`, que reduz opacidade e bloqueia). Teclado/leitor: nativos + `aria-describedby`/`aria-invalid` vindos do `Field`. Não usar `Input` cru em feature; não usar placeholder como único rótulo.
- **Field, FieldLabel, FieldDescription, FieldError, FormErrorSummary, focusFirstInvalidField** (`field.tsx`; teste `field.test.tsx`). Anatomia: `Field` gera `id`, `${id}-description`, `${id}-error`, clona o controle ou usa render prop injetando `id`, `aria-describedby` (ajuda + erro), `aria-invalid` e `aria-required`; `FieldError` é `<p role="alert">` com o `id` de erro; `FormErrorSummary` é `role="alert"` com itens que focam o campo; `focusFirstInvalidField(form)` foca `[aria-invalid="true"]`. Estados: normal, ajuda, erro local, erro de servidor, desabilitado, somente leitura. Teclado: Tab entra no campo; itens do resumo são botões. Leitor de tela: anuncia erro ao surgir e associa motivo ao campo. Usar em login e emissão fiscal (P1) e estender a onboarding/pedido/settings; não usar validação só por tooltip nativo. `noValidate` do formulário continua.
- **NativeSelect** (`native-select.tsx`; teste `native-select.test.tsx`). Anatomia: `<select>` nativo com seta decorativa `aria-hidden`; altura 44 px no toque / `lg:h-10` 40 px; raio 8; `bg-bg` + `border-border-control` + hover/foco/erro como o `Input`. Teclado/leitor: comportamento nativo do sistema. Usar para listas curtas sem busca; não usar para listas longas com busca (usar `Select`/combobox).
- **Select (Radix)** (`select.tsx`; teste `select.test.tsx`). Anatomia: gatilho igual visualmente ao `NativeSelect` (`bg-bg` + `border-border-control`), conteúdo em `popover`, item com check. Tamanho: gatilho 44 px no toque / 36–40 px em `lg+`. Teclado: setas, Home/End, Enter, Esc; foco preso no conteúdo e devolvido ao gatilho. Leitor: `aria-label`/label associado. Usar para listas longas; não usar para filtro de 2–10 opções se o nativo resolve.
- **Checkbox** (`checkbox.tsx`; teste `checkbox.test.tsx`). Anatomia: `<label>` com área clicável `min-h-11 min-w-11` (44 px) no toque e `lg:min-h-6 lg:min-w-6` (24 px) no desktop + caixa visual 16 px; suporta `indeterminate`; rótulo opcional. Estados: marcado, desmarcado, indeterminado, foco visível, desabilitado; estado nunca só por cor (check desenhado). Teclado: Espaço alterna; leitor: checkbox nativo com nome do `aria-label` ou do texto do label. Usar em seleção de tabela/lista e formulários; não usar checkbox como botão de ação imediata.
- **Badge → StatusPill / CategoryTag** (`badge.tsx`; teste `badge-status.test.tsx`). `StatusPill` = ícone obrigatório (`aria-hidden`) + palavra + lavagem/tinta `-fg` sobre `-bg` (5,24–6,50 claro / 5,61–6,77 escuro; AA, não AAA); `CategoryTag` = tom pastel com tinta `-fg` ≥4,5:1, **nunca** a cor da marca; contagem neutra separada. `Badge` mantém variantes de compatibilidade. Leitor: texto é o rótulo; ícone decorativo. Usar pílula só em status/categoria/contador/chip de visão; não usar para ação.
- **Tabs** (`tabs.tsx`; teste `tabs.test.tsx`). Anatomia: lista com indicador de 2 px na aba ativa; `TabsTrigger` com altura mínima 44 px no toque (`min-h-11 lg:min-h-9`), `scrollIntoView` da aba ativa; lista com `overflow-x-auto` existente até a migração mobile. ARIA do Radix (`role=tablist/tab/tabpanel`, `aria-selected`); teclado: setas, Home/End; foco visível. Usar para painéis irmãos no desktop; não usar como filtro sem painel (usar `SegmentedControl`) nem esconder aba no celular.
- **SegmentedControl** (`segmented-control.tsx`; teste `segmented-control.test.tsx`). Anatomia: grupo rotulado (`role="group"` + `aria-label`) com botões `type="button"`, `aria-pressed`; seleção = fundo `accent-soft` + texto `accent-ink` + contorno interno; 44 px no toque (`min-h-11`), 36 px em `lg+`; foco visível. Teclado: Tab entre botões, Enter/Espaço aciona (sem exigir setas). Leitor: anuncia pressionado/não pressionado. Usar para escolher um recorte entre poucos (modo Pedido/Avulsa, filtro de Inbox); não usar para navegação de página.
- **Dialog, Sheet** (`dialog.tsx`, `sheet.tsx`; teste `dialog-sheet-fechar.test.tsx`). Anatomia: overlay + conteúdo; fechar no canto com área **44×44 abaixo de `lg` e ≥24×24 no desktop**, ícone 18 px, **`aria-label="Fechar"`** (nunca “Close” para leitor de tela), foco visível. `DialogContent`: raio 16 (`sm:rounded-2xl`), `shadow-lg`. `Sheet`: largura 440–560 px no desktop (F1 `sm:max-w-md`), tela cheia no celular quando o uso pedir; raio conforme lado. Prop `busy`: desabilita fechar, bloqueia Esc/clique fora e não fecha enquanto grava. Teclado/leitor: Radix prende foco, Esc fecha, foco volta ao gatilho; título/descrição associados. Usar para confirmação/conteúdo focado; não usar para ação irreversível sem consequência explícita.
- **EmptyState, ErrorState** (`empty-state.tsx`, `error-state.tsx`; teste `empty-error-state.test.tsx`). Quatro telas distintas: sem dados (explica e oferece próximo passo), sem resultado de filtro (oferece limpar/refinar), sem permissão (diz o que pode fazer), erro (diz a causa e oferece “Tentar de novo”, `role="alert"`). Anatomia: ícone 24, título, frase, ação opcional; botão de retry via `Button`. Usar sempre que a tela puder estar vazia/errada; **nunca** usar `data.length === 0` para pintar “Nenhum item” quando a consulta falhou.
- **ChartCard, ChartTable** (`chart-card.tsx`; teste `chart-card.test.tsx`). Anatomia: título, descrição/leitura, unidade, período, fonte, ação “Ver tabela” (`aria-expanded` + `aria-controls`); `ChartTable` é `<table>` com `<caption>` e cabeçalhos; a tabela/lista numérica fica sempre no DOM (oculta visualmente quando fechada, não para leitor de tela); gráfico com `role="img"`/`aria-label` resumindo. Usar em todo gráfico; não depender de tooltip/cor para o número.
- **Card, Separator, Skeleton** (`card.tsx`, `separator.tsx`, `skeleton.tsx`; teste `primitivos-estados.test.tsx`). Cartão sem sombra em repouso, raio 12, padding 16–20; Separator decorativo `aria-hidden`; Skeleton na forma do conteúdo, sem spinner de página inteira quando só um bloco carrega. Spinner 14–16 px com rótulo textual no botão (implementado em `Button`).
- **DropdownMenu, Popover, Tooltip** (`dropdown-menu.tsx`, `popover.tsx`, `tooltip.tsx`; teste `primitivos-estados.test.tsx`). Item com rótulo curto (ícone opcional, atalho opcional); destrutivo separado; tooltip nunca é o único rótulo de ação primária; foco preso/devolvido (Radix) e Esc.

### 3.2 Padrão de produto — `PageHeader` (`components/patterns/page-header.tsx`; teste `page-header.test.tsx`)

Anatomia: eyebrow opcional (12 px, caixa alta, tracking +0,06em), H1 24 px/650, subtítulo, bloco de ações (1 primária + até 2 secundárias + “Mais” quando houver), linha própria de `views` (chips de visão) separada de `filters`; `headingLevel` 1/2 para cabeçalho embutido. Layout: empilha em tablet/celular (`flex-col`), ações em linha a partir de `lg`. Teclado/leitor: H1 único na página, `aria-label` na região de visões; chips são botões/links. Usar como único cabeçalho de página; não usar `NexusPageHeader` legado em tela nova (permanece até a família F2–F7 migrar) nem misturar chips de visão dentro da barra de filtros.

### 3.3 Fora de F1 (camada de domínio, F2–F7)

`AppShellMesa`, `ViewChips`, `DataTableMesa`/cartão mobile, `FilterBar` + URL, `RecorteDaLista`, `ConfirmDialog` de consequência, `DetailDrawer`, `KpiBand`, `MapPanel`/`RouteList`, `DensityToggle`, `AuditTrailRow`/`AuditDetailDrawer`, `ProvenanceBadge`/`AgentActionCard`. Fichas e gatilhos: `03-plano-migracao-visual-familias.md`. Não criar versão paralela.

---

## 4. Padrões de tela

- **Casca/navegação:** Sidebar (lg+), TopBar, MobileDock (4 destinos + criar), gaveta `MobileSidebar`, ⌘K e `/app/busca`; link “Pular para o conteúdo”, landmarks rotulados, `main` com `relative/min-w-0/overflow-auto/h-dvh` (correção do scroll do cliente no baseline).
- **Cabeçalho e abas:** um `PageHeader` por tela; `Tabs` no desktop, `SegmentedControl`/lista/select no celular com aba ativa visível e alvo 44 (F2–F7).
- **Listas, busca e filtros:** busca cresce; até 2 selects primários; avançados colapsados; chips ativos removíveis + limpar; recorte explícito (“Mostrando X–Y de Z neste filtro · N no total”); tabela densa no desktop e cartão no celular (F2–F7).
- **Formulários e validação:** `Field`/`FieldError`; rótulo persistente; ajuda e erro via `aria-describedby`; resumo no submit quando houver mais de um erro; foco no primeiro inválido; erro de servidor em `role=alert`; erro nunca fecha diálogo. P1: login e emissão fiscal.
- **Diálogos e sheets:** consequência explícita para irreversível; fechar 44/24 + “Fechar”; `busy` não fecha; foco volta ao gatilho.
- **Dashboards:** `ChartCard`/`ChartTable`; resumo textual, unidade, período, fonte; cor nunca é o único código; tooltip não é a única fonte do número.
- **Mapas e dados:** lista textual equivalente; atribuição OSM ODbL sempre visível; cabine mantém alvos ≥48 px, safe area e ações de rota (F3).
- **Chat/IA:** papel de mensagem, streaming com `aria-live`, copiar com confirmação, tentar de novo, fontes; nenhuma ação externa/financeira por IA em um clique (F5/Planos 04–06).
- **Responsivo:** 390/320 px sem overflow de documento **e** sem rolagem interna escondida; zoom de texto 200% e reflow 400% são alvo de verificação (não medidos nesta rodada).
- **Impressão/PDF:** fora da moldura da casca; PDF de LGPD sem marca; romaneio/nota seguem o documento do produto.
- **Anti-padrões:** erro confundido com vazio; `data.length === 0` como único critério; esconder coluna no celular sem fallback; pílula em ação de ferramenta; hex solto em componente; `text-[10px]`/`text-[11px]`; campo com borda divisória (1,21:1); fechar overlay com ícone de 16 px; nome técnico de variável/status em tela de operador.

---

## 5. Conteúdo e voz

- **Idioma:** português do Brasil; frases curtas; verbo de ação no botão (“Salvar”, “Emitir NF-e”, “Tentar de novo”, “Ver tabela”). Evitar “OK/Close” e jargão técnico em tela de operador.
- **Erros:** causa + próximo passo, sem drama; erro de campo abaixo do campo e anunciado; erro de servidor no mesmo contrato.
- **Vazio:** explica por que está vazio e qual é o próximo passo (sem dados ≠ sem resultado de filtro ≠ sem permissão).
- **Carregando:** “Salvando…”, “Carregando…”, “Emitindo…” no mesmo lugar da ação; sem prometer sucesso antes da resposta.
- **Números e datas:** R$ com moeda explícita, `tabular-nums`, unidade e período visíveis; documento/telefone formatados para leitura; horário local com fuso quando cruzar contexto.
- **Permissão:** diz o que a pessoa pode fazer e a quem pedir, sem expor nome técnico de variável/status interno.
- **White-label:** nenhum nome de produto/revendedor fixo em texto que alcança usuário; a marca resolve do banco.

---

## 6. Acessibilidade

**Piso:** WCAG 2.2 nível AA como mínimo de engenharia. **Meta:** AAA (1.4.6) como objetivo; “modo leitura AAA” é opcional e **não entra em F1** (decisão D7). **Nenhuma afirmação de conformidade AA/AAA é feita:** a validação foi estática + testes unitários/jsdom; não houve navegador, axe novo, leitor de tela, teclado real, zoom/reflow ou dispositivo físico nesta rodada (ver §10).

- **Alvos:** 44×44 px abaixo de `lg`; mínimo 24×24 px no desktop; caixa visual pode ser menor que a área clicável via `label`/padding. F1 aplica nos primitivos e nas telas dos quick wins; o resto do produto entra nas famílias F2–F7 (remanescentes declarados na §10).
- **Foco e teclado:** `:focus-visible` 2 px + folga, fallback `forced-colors`; ordem lógica; Radix prende foco em Dialog/Sheet/Select/Dropdown e devolve ao fechar; Esc fecha; setas em abas/menus; nenhum `outline-none` sem substituto.
- **Contraste:** calculado pela fórmula WCAG 2.2 a partir dos hex de `app/globals.css`, não medido em pixel: `ink` 19,79 / 17,18; `ink-muted` e `ink-subtle` 7,81 / 6,94 (surface), 7,17 / 5,86 (surface-2); `line-control` 4,74 / 3,78 (surface), 4,74 / 4,18 (bg), 4,35 / 3,19 (surface-2); `accent-fg/accent` **17,18:1 claro** e **14,23:1 escuro**; `destructive-fg/destructive` 4,57 / 6,21; status 5,24–6,50 / 5,61–6,77. Estilos pontuais fora dos tokens e marca adversarial não foram medidos nesta rodada.
- **Formulários:** erro associado (`aria-describedby`/`aria-invalid`/`role=alert`), resumo no submit, foco no primeiro inválido; `autoComplete` e rótulo persistente; nunca placeholder como único rótulo. Cobertura P1: login e emissão fiscal; o restante do produto (P2) segue declarado como dívida.
- **Dados e cor:** status sempre com ícone + palavra; gráficos com tabela/lista numérica equivalente; mapas com lista de paradas; categoria não depende só de cor.
- **Movimento:** `prefers-reduced-motion: reduce` respeitado; sem animação ornamental.
- **Como testar (quando houver ambiente):** axe completo rota a rota (não só serious/critical), tabulação manual, leitor de tela (NVDA/VoiceOver), 320 px/400% zoom, texto 200%, `forced-colors`, `prefers-reduced-motion`, marca adversarial. Até lá, testes unitários cobrem contratos de classe/ARIA, não a experiência real.

---

## 7. White-label e temas

- **Resolve do banco:** nome, logo, favicon e rampa de acento (`platform_branding` na instalação; `organizations.settings.branding` na organização). O CSS injetado reescreve a rampa `--color-accent-*`; os papéis de acento derivam dela. `.env` (`APP_NAME`/`APP_LOGO_URL`/`APP_ACCENT_HEX`) é semente e piso de rollback, não fonte.
- **Fixo do sistema:** superfícies, tintas, divisórias, status e categorias. O revendedor não troca status nem fundo; a derivação do acento continua obrigada a passar no contraste (testes de marca existentes seguem gate).
- **Login × app:** login usa a marca da instalação; app usa a da organização. Sem logo, nome em texto. Logo com altura fixa e largura livre.
- **Fora do DOM:** usar `marcaDaSaida()` (`lib/branding/saida.ts`) para e-mail, remetente, ícone e `issuer` de MFA; nunca entregar `MarcaResolvida` a template.
- **PDF de LGPD:** sem marca; nomeia controlador (`organizations.legal_name`) e DPO — decisão, não omissão.
- **Tema:** dark-first até decisão com dados de uso (D3); claro “Papel” (`[data-theme="light"]`) e escuro “Grafite” (`[data-theme="dark"]`) com paridade real de papéis e estados. Subárvore clara sob página escura é suportada pelos aliases; marca adversarial ainda precisa de medição visual.
- **Proibido:** nome do produto/revendedor hardcoded em código que alcança usuário, logo por URL fixa, PDF LGPD com marca, e-mail com token de marca em vez de `marcaDaSaida()`.

---

## 8. Registro de decisões (ADR)

| ID | Data | Decisão | Dono | Consequência / reversão |
|---|---|---|---|---|
| D1 | 18/12/2026 | **Não comprar AffectUI Pro agora**; direção própria com shadcn/Radix + componentes do projeto; 0 cópia literal | Dono + CTO | Reavaliar só com licença clara e reaproveitamento real; reverter = voltar a decidir sem dependência paga |
| D2 | 18/12/2026 | **Manter Phosphor** canônico; Lucide confinado a `components/ui/`; Hugeicons não entra sem licença/ganho | Dr. Eggbot + CTO | Novo ícone de feature usa Phosphor; reversão exige plano próprio |
| D3 | 18/12/2026 | **Dark-first** até medir uso; paridade claro/escuro; não trocar default por gosto | Dono + CTO | **Aberto:** padrão futuro e preferência explícita Claro/Escuro/Sistema |
| D4 | 18/12/2026 | **Edição em célula** só em campos reversíveis de baixo risco, com Produto/Dr. Eggbot; nunca fiscal/pagamento/estoque/total | Produto + Dr. Eggbot | **Aberta:** não implementada; decisão final pendente |
| D5 | 18/12/2026 | **Migração por famílias** (F2–F7); codemod auxiliar; sem big-bang | CTO + Dr. Eggbot | Cada PR é revertível isoladamente |
| D6 | 18/12/2026 | **Remotion/vídeo** opcional, fora do gate, só depois de ondas reais | Dono | Não é ferramenta de auditoria |
| D7 | 18/12/2026 | **AA como piso, AAA como meta**; “modo leitura AAA” opcional e declarado; sem afirmar conformidade global | Dono + Produto | **Aberto:** alcance do modo AAA; não entra em F1 |
| D8 | 18/12/2026 | **Pagamento parcial na aba Títulos fora** até decisão do dono; diálogo de consequência com valor cheio, observação opcional e estorno confirmado entram sem ela | Dono (com Produto) | Financeiro 0233 já tem parcial; Títulos 0227 não muda por suposição |
| D9 | 18/12/2026 | **“Nexus Mesa” é nome de trabalho** da direção visual, não renomeação de produto | Dono | Não vai para tela/material externo sem decisão de marca |
| F0-1 | 18/12/2026 | Aliases de papel só para valor já pintado (`--accent*`, `--surface-*`, `--ink*`, `--line-*`, `--status-*-fg/bg`); `--surface-3`/`--selected-*` ficam fora de F0; `--focus-ring` entra com a paleta shadcn (F0-2) como `#737373` nos dois temas | Design UX (Plano 02, direção Dr. Eggbot) | Reverter = remover blocos de papel; canônico intacto (a paleta shadcn de F0-2 muda a pintura de forma visível). O canal RGB `--ink` do `app/uimaxxing.css` virou `--raise-tint` (mesmos valores) para não colidir com o papel `--ink` (achado QA) |
| F1-1 | 18/12/2026 | F1 aplica nos primitivos: Button raio 8 e `loading`; Input/Select/NativeSelect `bg-bg`+`border-border-control`; Dialog/Sheet fechar 44/24 + “Fechar”; `Field` com erro programático e foco; `Checkbox` 44/24; `Tabs`/`SegmentedControl` ARIA e alvo 44; `EmptyState`/`ErrorState`/`ChartCard`/`ChartTable`/`PageHeader` | Design UX / Dr. Eggbot | Cada PR é revertível; telas fora dos quick wins seguem na família |
| F0-2 | 19/12/2026 | **Paleta padrão shadcn/ui neutral** (light/dark) substitui a paleta lavanda da D2 §3.1; exceções AA: campo e foco `#737373` nos dois temas, texto secundário claro `#525252`, destrutivo escuro `#ff6467` com texto `#171717`; status success/warning/error/info mantêm os pares D2; white-label continua sobrescrevendo a rampa accent em runtime | Dono (direção) + Dr. Eggbot | Reverter = voltar os tokens de `app/globals.css` e a régua congelada; sem mudança de regra/schema/API |

**Decisões ainda abertas:** tema padrão futuro (D3); alcance do modo leitura AAA (D7); edição em célula (D4); pagamento parcial na Títulos (D8); fonte canônica de “Recebido” (Títulos 0227 × Indicadores 0233/I-02); reservas/inventário/estoque mínimo (roadmap do dono); mobile como canal principal de Clientes/Financeiro; escopo da tela self-service (só horários já basta para fechar o beco atual). Nenhuma é implementada por suposição.

---

## 9. Governança e mudança

- **Papéis:** Dr. Eggbot decide direção e assina design; Design UX guarda `DESIGN.md`, `docs/design-system/` (histórico) e `docs/white-label.md` e executa; Produto valida regra de negócio; QA é gate de evidência; CTO fecha gates.
- **Fluxo:** proposta → revisão de design → decisão registrada na §8 → PR pequeno por item/família com evidência → CI verde (`typecheck`, `lint`, `test:unit`, `test:shell` se tocar, `e2e` relevante) → capturas antes/depois quando houver UI → parecer/QA.
- **Regras automatizadas:** `tests/unit/design-tokens-papeis.test.ts` (papéis, contraste, hex preservado), `tests/unit/design-system-guardas.test.ts` (piso 12 px = 0; ratchet de controles crus e imports proibidos em código novo), `tests/unit/tailwind-tokens.test.ts`, `branding-*.test.ts`, `docs-de-design-nao-contradizem-o-css.test.ts`. ESLint (aviso) para `text-[10px]`/`text-[11px]` e menores e para controle cru fora de `components/ui`; o teste de guarda bloqueia o piso de 12 px (erro em CI) e o ratchet de controles crus; em F7 o lint vira bloqueante para ambos.
- **Flags:** F0 sem mudança visual (revert simples). F1 e quick wins por PR revertível; flag por módulo quando a mudança alterar fluxo de tela.
- **Versionamento:** `DESIGN.md` é versionado por gates (vNext no G-DS1; v1.0 no G-DS7); `docs/design-system/` é histórico imutável; `app/globals.css` é a fonte dos valores.
- **Proibido:** nova dependência por impulso, segunda fonte de tokens, hex solto em componente, cópia literal de terceiro, marca hardcoded, decisão aberta escrita como regra.

---

## 10. Limites conhecidos e dívida

- **Não medido nesta rodada (F0/F1/quick wins):** a lista final do que foi ou não executado vive no relatório do `G-DS1`; sem ambiente de navegador/axe/leitor de tela/teclado real/zoom/reflow/dispositivo físico, isso fica declarado como **não medido**. Contrastes são calculados dos hex; alvos são verificados por classes/testes jsdom. Marca adversarial e PDFs não foram capturados sem harness.
- **Dívida do baseline:** 572 controles crus fora de `components/ui` e sem testes (341 `<button>`, 124 `<input>`, 90 `<select>`, 17 `<textarea>` em 186 arquivos). F1 migra os fluxos P1 (login, EmitirNota, FilterBar, ContactsTable — contagem antes/depois no relatório do gate); o restante continua mapeado para F2–F7. 373 textos de 10/11 px em 116 arquivos foram substituídos por 12 px (D1-14) e ficam sob lint/teste.
- **Telas ainda com `NexusPageHeader`/headers locais:** migram para `PageHeader` em F2–F7; nenhuma tela foi redesenhada nesta frente.
- **Itens da D1 fora deste gate:** Auditoria com linha expansível/drawer (D1-12), tabelas → cartão em todas as telas (D1-16), modo leitura AAA medido (D1-17), total/recorte em cargas (D1-19), navegação secundária mobile completa (D1-10), Nuvemshop (D1-18), confirmação de papel (D1-20) e famílias visuais F2–F7.
- **Pessoas com deficiência ainda não foram consultadas;** testes com usuários reais e leitor de tela seguem pendentes. **AAA é meta, nunca selo.**
