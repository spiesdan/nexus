# Total dos produtos no rascunho de NF-e avulsa — evidência Frontend

- **Frente:** F1 urgente do dono — total acumulado no rascunho de NF-e avulsa.
- **Branch:** `fix/total-produtos-rascunho-avulsa` · **Base:** `nexus/main` `6734e48dbf21eaf5d251931886efb085cb07bd05`
- **PR:** aberto para `main`, sem merge.
- **Data:** 18/12/2026

## O que foi feito

- **Novo helper** `app/app/notas/_components/total-avulsa.ts`: fonte única do subtotal do item e dos totais da avulsa, importando `subtotalDoItem` de `@/lib/schemas/pedidos` (não reimplementa arredondamento). Converte preço digitado em reais → centavos com `Math.round((Number(preco_cents) || 0) * 100)`, trunca a quantidade em inteiro ≥ 0, limita o desconto a 0–100 só para a conta exibida e lê o frete já em centavos (mesma semântica de `EmitirNota.tsx` / `lib/fiscal/emitir-nota.ts:140-142`). Campos vazios/inválidos nunca viram `NaN`, `Infinity` ou negativo.
- **`app/app/notas/_components/EmitirNota.tsx`** (modo avulsa somente; modo pedido intacto):
  - cada item (`nfe-item`) ganhou `Subtotal: R$ X` (`data-testid="nfe-item-subtotal"`);
  - bloco **"Resumo da venda"** (`data-testid="nfe-resumo-venda"`) sempre visível no modo avulsa, abaixo dos itens e imediatamente acima dos botões `Salvar rascunho` / `Emitir`:
    - **Total dos produtos** (`data-testid="nfe-total-produtos"`, `aria-live="polite"`, `aria-atomic="true"`, destaque `text-xl font-semibold`) = Σ subtotais dos itens (já líquido do desconto de cada um; sem frete; `R$ 0,00` sem itens);
    - **Descontos nos itens** (linha informativa, só quando > 0) = soma bruta − total dos produtos, com a nota "Os descontos de cada item já estão aplicados no Total dos produtos." (nunca subtrai de novo);
    - **Frete** (só quando `frete_cents` > 0) = `comoMoeda(freteCents, "BRL")`;
    - **Total da nota** (`data-testid="nfe-total-nota"`) = Total dos produtos + frete, igual ao `totalCents` de `emitir-nota.ts:140-142`;
    - nenhuma linha de imposto/tributo é criada;
  - rótulo visível e `aria-label` do preço passaram de **"Preço (centavos)"** para **"Preço unitário (R$)"**, mantendo o valor digitado e a conversão ×100 no payload;
  - tudo é derivado sincronamente do estado (`avulsa.itens` + `avulsa.frete_cents`): atualiza ao adicionar/remover/editar qtd/preço/desconto/frete e ao **Retomar** rascunho, sem salvar, sem emitir e sem chamada HTTP.
- **Payload e contrato intactos:** `montarPayloadDoRascunho`, schema estrito de rascunho, `emitirAvulsa`, `/api/v1/invoices/validar`, `POST /api/v1/invoices`, rotas, `lib/fiscal/**`, `lib/schemas/**` e migrations não foram tocados. Nenhum campo de total viaja no rascunho ou na emissão.
- **Testes atualizados/adicionados:**
  - `tests/unit/nfe-avulsa-emissao.test.tsx` (8 testes; 4 novos): R1 soma ao vivo com 3 itens e sem chamada de API; R2 helper e tela com campos vazios/inválidos; R3 desconto informativo/frete 450 e frete zero/ausência de imposto; R4 paridade exibido × fórmula do servidor e payload de `/validar` e `/invoices` idêntico e sem campo de total; R6 rótulo novo e conversão ×100.
  - `tests/unit/nfe-avulsa-rascunho.test.tsx` (9 testes; 1 novo): R5 total imediatamente após Retomar (R$ 28,50 / R$ 1,50 / R$ 4,50 / R$ 33,00), estado vazio R$ 0,00, só frete no resumo, payload sem total e round-trip preservando o total derivado; `Descartar` com formulário vazio mantém R$ 0,00.
  - `tests/e2e/notas-rascunho-avulsa.spec.ts`: rótulo novo, asserts ao vivo de subtotal/Total dos produtos/Total da nota ao digitar e ao editar qtd/desconto, comprovando zero escritas de rascunho e zero chamadas de emissão antes de salvar; asserts do total logo após Retomar; `Descartar` já coberto pelo fluxo existente.

## R0 — reprodução antes de codar

- **Produção v5.3.0: NÃO acessada por este Frontend** (sem credenciais de produção; o plano proíbe salvar/emitir/descartar). O CTO mediu que `app/app/notas/_components/EmitirNota.tsx` é idêntico em v5.3.0 e em `nexus/main` `6734e48d`.
- **Reprodução no `main` `6734e48d` (antes de qualquer alteração de código):** tela real `EmitirNota` montada numa rota temporária `/preview-nota-avulsa` (removida antes do commit), com uma **fixture fictícia** de rascunho de 3 itens (Cliente Exemplo Ltda; produtos com sufixo "(exemplo)") retomada pela lista de rascunhos. Toda a rede `/api/v1/**` foi interceptada no navegador; nenhum POST/PATCH/DELETE passou; nada foi salvo, emitido ou descartado; nenhuma produção/VPS foi tocada.
- **Antes (8 PNGs `antes-*`):** os 3 itens aparecem com descrição/código/NCM/Qtd/Preço/Desconto, mas **não há subtotal por linha nem total acumulado**; o rótulo visível é **"Preço (centavos)"**. `Total dos produtos`/`Total da nota`/`Resumo da venda` ausentes em todos os cenários. Nenhum `NaN`, nenhuma linha de imposto.

## R7 — prova visual (depois)

Pasta: `evidence/2026-12-18-total-rascunho-avulsa/` · `medicoes.json` (combinado) contém `medicoes-antes.json` e `medicoes-depois.json`.

- **Cenários:** desktop **1280×900** e mobile **390×844**, claro e escuro (4 cenários), com a tela real `EmitirNota` em rota temporária e rede interceptada; overlays de desenvolvimento (Next/TanStack Query) ocultados apenas por CSS na captura, sem alterar a tela.
- **Fixture retomada (3 itens + frete R$ 4,50):**
  - Pão: 2 × R$ 10,00 = **R$ 20,00** (`Subtotal: R$ 20,00`);
  - Café: 1 × R$ 30,00 com 10% = **R$ 27,00** (`Subtotal: R$ 27,00`);
  - Arroz: 3 × R$ 12,50 com 5% = **R$ 35,63** (R$ 37,50 − R$ 1,875 arredondado ao centavo; `Subtotal: R$ 35,63`);
  - **Resumo da venda:** `Total dos produtos` **R$ 82,63** · `Descontos nos itens` **R$ 4,87** (informativo) · `Frete` **R$ 4,50** · `Total da nota` **R$ 87,13** · nota de que os descontos já estão aplicados.
- **Atualização ao vivo medida:** mudando a Qtd do 1º item de 2 → 3, `Subtotal` do Pão vira R$ 30,00, `Total dos produtos` **R$ 92,63** e `Total da nota` **R$ 97,13**, sem perder o foco nem chamar API.
- **Hierarquia/posição:** no desktop (viewport 900), com a âncora nos botões, o Resumo fica em y=647–848 e os botões logo abaixo, visíveis juntos; no mobile 390×844, Resumo em y=575–784 e botões `Salvar rascunho` (144×44) e `emitir` (76×44) visíveis na mesma janela, imediatamente abaixo. O Resumo também aparece na página inteira (fullPage).
- **Sem overflow horizontal:** `scrollWidth - innerWidth = 0` nos 4 cenários (desktop 1280; mobile 390).
- **Sem erros de página** (`pageErrors=0`), sem `NaN` no texto, sem a palavra "Imposto" no corpo, sem "Preço (centavos)" visível (3 rótulos "Preço unitário (R$)" presentes), `aria-live="polite"` no Total dos produtos.
- **Rede observada (todas as capturas):** só `GET /api/v1/products?limite=2000`, `GET /api/v1/fiscal-invoice-drafts`, `GET /api/v1/contacts?...`; **0 POST/PATCH/DELETE**.
- **Toque no celular:** botões de ação medidos 44 px de altura (classe `h-11` abaixo de `lg`); inputs seguem a altura padrão do design system (`h-10`, 40 px), inalterada neste PR.
- **Arquivos PNG (20, todos citados aqui individualmente):**
  - **Antes (8):** `evidence/2026-12-18-total-rascunho-avulsa/antes-desktop-light.png` · `evidence/2026-12-18-total-rascunho-avulsa/antes-desktop-light-acoes.png` · `evidence/2026-12-18-total-rascunho-avulsa/antes-desktop-dark.png` · `evidence/2026-12-18-total-rascunho-avulsa/antes-desktop-dark-acoes.png` · `evidence/2026-12-18-total-rascunho-avulsa/antes-mobile-390x844-light.png` · `evidence/2026-12-18-total-rascunho-avulsa/antes-mobile-390x844-light-acoes.png` · `evidence/2026-12-18-total-rascunho-avulsa/antes-mobile-390x844-dark.png` · `evidence/2026-12-18-total-rascunho-avulsa/antes-mobile-390x844-dark-acoes.png`.
  - **Depois, página inteira (4):** `evidence/2026-12-18-total-rascunho-avulsa/depois-desktop-light.png` · `evidence/2026-12-18-total-rascunho-avulsa/depois-desktop-dark.png` · `evidence/2026-12-18-total-rascunho-avulsa/depois-mobile-390x844-light.png` · `evidence/2026-12-18-total-rascunho-avulsa/depois-mobile-390x844-dark.png`.
  - **Depois, foco nos botões (4):** `evidence/2026-12-18-total-rascunho-avulsa/depois-desktop-light-acoes.png` · `evidence/2026-12-18-total-rascunho-avulsa/depois-desktop-dark-acoes.png` · `evidence/2026-12-18-total-rascunho-avulsa/depois-mobile-390x844-light-acoes.png` · `evidence/2026-12-18-total-rascunho-avulsa/depois-mobile-390x844-dark-acoes.png`.
  - **Depois, edição ao vivo Qtd 2→3 (4):** `evidence/2026-12-18-total-rascunho-avulsa/depois-desktop-light-editado-acoes.png` · `evidence/2026-12-18-total-rascunho-avulsa/depois-desktop-dark-editado-acoes.png` · `evidence/2026-12-18-total-rascunho-avulsa/depois-mobile-390x844-light-editado-acoes.png` · `evidence/2026-12-18-total-rascunho-avulsa/depois-mobile-390x844-dark-editado-acoes.png`.
- **Outros arquivos da pasta:** `evidence/2026-12-18-total-rascunho-avulsa/medicoes-antes.json`, `evidence/2026-12-18-total-rascunho-avulsa/medicoes-depois.json`, `evidence/2026-12-18-total-rascunho-avulsa/medicoes.json`, `evidence/2026-12-18-total-rascunho-avulsa/SHA256SUMS`, `evidence/2026-12-18-total-rascunho-avulsa/RELATORIO-FRONTEND.md`.

## R8 — gates executados (Frontend)

- **Testes unitários focados:** `pnpm exec vitest run --maxWorkers=4 tests/unit/nfe-avulsa-emissao.test.tsx tests/unit/nfe-avulsa-rascunho.test.tsx tests/unit/fiscal-prontidao.test.ts tests/unit/fiscal-invoice-drafts-migration.test.ts tests/unit/inventario-delta.test.ts` → **5 arquivos, 48 testes verdes**.
- **Typecheck:** `NODE_OPTIONS=--max-old-space-size=6144 pnpm exec tsc --noEmit -p tsconfig.typecheck.json` → exit 0.
- **ESLint:** `pnpm exec eslint` nos 5 arquivos alterados → **0 erros** (3 warnings pré-existentes em `EmitirNota.tsx`: `set-state-in-effect` na linha 566 e `itensSemPreco` não usado; nada novo).
- **Release:** `pnpm run release:conferir` → exit 0; **5.3.0 + minor = 5.4.0** com 6 fragmentos; o novo `.changes/total-produtos-rascunho-avulsa.md` (`impacto: nada_mudou`, `secao: corrigido`, título "Rascunho de NF-e avulsa mostra o total dos produtos ao vivo") está incluído.
- **E2E local:** `tests/e2e/notas-rascunho-avulsa.spec.ts` atualizado, mas **não rodado** neste ambiente (sem Docker/Supabase local de pé; ele só está em `full.txt`, não no smoke). QA precisa rodar no head ou declarar não medido, conforme o plano.

## Parecer visual da Design UX (R7)

- **Aprovado, sem bloqueantes**, sobre os prints em `Shared/nexus-fiscal/2026-12-18-total-rascunho-avulsa/`: "Total dos produtos" R$ 82,63 é o número-herói claro (caixa 28px vs 24px de "Total da nota"); descontos em cinza com contraste AA (5,7:1 claro / 5,3:1 escuro); frete e total da nota claros; subtotais por item e "Preço unitário (R$)" legíveis nos dois temas; mobile 390×844 com resumo e botões na mesma tela, alvos 44px e overflow 0; claro/escuro OK.
- **Observações não bloqueantes (follow-up, não alteram o head):**
  - a linha "Descontos nos itens" ocupa a mesma coluna dos valores somáveis e a nota só aparece depois do "Total da nota"; a UX sugeriu "Descontos já aplicados nos itens" ou a nota colada na linha;
  - os prints `-acoes` encostam os botões no rodapé (0–1px de folga) e cortam a curva inferior do botão; a UX sugeriu respiro inferior com `env(safe-area-inset-bottom)` e recapturar com 16–24px abaixo dos botões; a prova não cobre chrome do navegador nem 360px;
  - "Frete (centavos)" com 450 destoa do preço agora em R$ (passar a exibir/entrar em R$ fica para follow-up).

## Não medido / pendências do gate

- Produção v5.3.0 (R0 read-only) e o rascunho real do dono: não acessados por mim; evidência "antes" foi reproduzida no `main` com fixture fictícia, e o código é idêntico à v5.3.0. QA precisa reproduzir em produção somente leitura e no rascunho do dono.
- E2E Playwright contra banco real (R8): não rodado localmente (sem Docker/Supabase local de pé); QA roda no head ou declara não medido.
- PASS formal do QA (R9): aguardando gate no head do PR.
- Prova em produção (R10): DevOps/QA após merge e deploy; nenhum deploy, tag ou merge feito aqui.
- Não foram tocados schema, migrations, rotas, `lib/fiscal/**`, `lib/schemas/**`, produção ou VPS.
