import { expect, test } from "@playwright/test";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";

test.setTimeout(300_000);

/**
 * Jornada 1 — Venda (§86): login → cliente → pedido → produtos → desconto →
 * pagamento → aprovação → pedido criado.
 *
 * Mapeamento para a UI real (não inventado): o editor de `/app/pedidos/novo`
 * é uma página só, com as quatro seções do Mercos — 1 Cliente · 2 Representada
 * · 3 Produtos · 4 Detalhes do pedido — e o spec se encaixa assim:
 *
 * - **cliente**: contato criado pela API (a criação não é o que se testa) e
 *   ESCOLHIDO pelo autocomplete da tela (`#busca-cliente`);
 * - **produtos**: busca `#busca-produto` + clique no destaque (Enter faz o
 *   mesmo);
 * - **desconto**: `Desconto (%)` nos totais da seção Produtos — 3% fica DENTRO do teto
 *   da política (`desconto_max_vendedor_pct`, default 5%), então o pedido
 *   nasce `aprovado`;
 * - **pagamento**: não existe etapa de método de pagamento no produto — o que
 *   existe é `Condição de pagamento` (texto livre que gera as parcelas do
 *   resumo), na seção Detalhes do pedido;
 * - **aprovação**: pedido acima do teto só escala para `em_analise` quando o
 *   papel é menor que manager (aqui é admin, então não dispara sozinho). O
 *   passo é exercitado de propósito criando um pedido já em `em_analise` e
 *   aprovando-o pela tela ("Aprovar pedido" → pill "Aprovado" → "Faturar
 *   pedido" vira o próximo passo);
 * - **pedido criado**: `Gerar pedido` na barra do rodapé (o primário saiu do
 *   cabeçalho e é único no DOM) → toast `Pedido criado: PED-…` + redirect para
 *   `/app/pedidos`, ficha aberta pelo card da lista.
 *
 * Guardas de ambiente: o autosave (`localStorage["pedido-rascunho:<org>:<user>"]`)
 * é limpo no início — um rascunho deixado por outra execução restauraria itens
 * alheios no passo Cliente; produto nasce com `controla_estoque: false` porque
 * estoque não é o que esta jornada mede.
 */
test("jornada 1 (venda) — do login ao pedido criado, aprovado e faturável", async ({ page }) => {
  const carimbo = Date.now();
  const cliente = `Cliente Jornada Venda ${carimbo}`;
  const codigo = `JV${carimbo}`;
  const condicaoE2E = "À vista (e2e)";
  const condicaoCodigo = `e2e_avista_${carimbo}`;

  await page.addInitScript(() => {
    for (let i = window.localStorage.length - 1; i >= 0; i--) {
      const chave = window.localStorage.key(i);
      if (chave?.startsWith("pedido-rascunho")) window.localStorage.removeItem(chave);
    }
  });
  await loginComoAdmin(page, lerCreds());

  // Pré-condições pela API: produto, contato e condição de pagamento. A
  // jornada sob teste começa na tela do editor — não há seed e2e de catálogo
  // nem de conditions no baseline.
  const produto = await page.request.post("/api/v1/products", {
    data: {
      codigo,
      nome: `Produto Jornada Venda ${carimbo}`,
      preco_cents: 4990,
      controla_estoque: false,
    },
  });
  expect(produto.status(), "não deu para criar o produto de teste").toBe(201);
  const produtoId = ((await produto.json()) as { data: { id: string } }).data.id;

  const contato = await page.request.post("/api/v1/contacts", {
    data: { display_name: cliente, source: "manual" },
  });
  expect(contato.status(), "não deu para criar o contato de teste").toBe(201);

  const condicao = await page.request.post("/api/v1/payment-methods", {
    data: {
      tipo: "prazo",
      codigo: condicaoCodigo,
      nome: condicaoE2E,
      dias_prazo: 0,
      ativo: true,
    },
  });
  expect(condicao.status(), "não deu para criar a condição de pagamento").toBe(200);

  // 1. Seção Cliente — escolher pelo autocomplete (o nome digitado sozinho é
  // o caminho do cliente avulso; aqui o cliente é real).
  await page.goto("/app/pedidos/novo");
  await expect(page.getByRole("heading", { level: 1, name: /novo pedido/i })).toBeVisible({
    timeout: 20_000,
  });
  await page.locator("#busca-cliente").fill(cliente);
  await page.getByRole("button", { name: new RegExp(cliente) }).click();
  await expect(page.locator("#busca-cliente")).toHaveValue(cliente);

  // 2. Seção Produtos — busca por código, destaque clicado, item na lista.
  // A página é única: a seção já está visível, não há "Continuar".
  await page.locator("#busca-produto").fill(codigo);
  // A lista da busca é `listbox` com `role=option` (nome acessível do
  // resultado) — não é botão: clicar no "button" aqui nunca acha nada.
  await page.getByRole("option", { name: new RegExp(codigo) }).click();
  // O stepper do item tem 3 elementos com o label "Quantidade" (o input e os
  // dois botões ±) — o que prova item adicionado é o input de quantidade.
  await expect(page.getByRole("spinbutton", { name: "Quantidade" })).toBeVisible();

  // 3. Seção Detalhes — pagamento (condição) + desconto dentro do teto.
  // A condição agora é uma lista fechada: só o que está cadastrado. A própria
  // jornada cria "À vista (e2e)" pela API antes de abrir o editor.
  await page.locator("#condicao").selectOption({ label: condicaoE2E });
  // Condição cadastrada com código próprio não pode fazer o select voltar ao
  // placeholder: o código e o rótulo escolhidos continuam visíveis.
  await expect(page.locator("#condicao")).toHaveValue(condicaoCodigo);
  await expect(page.locator("#condicao option:checked")).toHaveText(condicaoE2E);
  await page.locator("#desconto-pct").fill("3");
  // A ESCOLHA DE NF MORA EM DETALHES (não na barra): o pedido criado leva
  // `exige_nf: true` e a ficha já nasce com o toggle marcado.
  await expect(page.locator("#exige-nf")).toBeVisible();
  await page.locator("#exige-nf").check();

  // 4. Os totais ficam na seção Produtos; o primário vive na barra do rodapé.
  //    Por papel + nome (não por testid): o botão é o mesmo em qualquer layout
  //    e o teste deve provar o que o vendedor vê e clica.
  await expect(page.locator("#resumo")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Gerar pedido$/ })).toHaveCount(1);
  await page.getByRole("button", { name: /^Gerar pedido$/ }).click();

  const toast = page.locator("[data-sonner-toast]").filter({ hasText: "Pedido criado" }).first();
  await expect(toast).toBeVisible({ timeout: 30_000 });
  const numero = ((await toast.textContent()) ?? "").match(/PED-\d+/)?.[0];
  expect(numero, "o toast de sucesso devolve o número do pedido").toBeTruthy();

  // 6. Pedido criado — a tela volta para a lista; a busca PELO NÚMERO acha o
  // card e o link do número abre a ficha. Buscar por número é o caminho que a
  // pessoa usa de verdade (telefone, romaneio, boleto) e já devolveu lista
  // vazia uma vez: a rota só olhava nome/documento do cliente.
  await page.waitForURL((url) => url.pathname === "/app/pedidos", { timeout: 20_000 });
  await page.getByRole("textbox", { name: "Buscar" }).fill(numero!);
  await expect(page.locator(".animate-pulse")).toHaveCount(0, { timeout: 20_000 });
  const card = page.getByRole("link", { name: numero!, exact: true });
  await expect(card, "o pedido criado aparece na lista").toBeVisible({ timeout: 15_000 });
  await card.click();

  // 7. Ficha: dentro do teto o pedido nasce Aprovado — o próximo passo da
  // máquina de status é "Faturar pedido", e é isso que prova a aprovação.
  await page.waitForURL(/\/app\/pedidos\/[0-9a-f-]+/, { timeout: 20_000 });
  await expect(page.getByRole("heading", { level: 1, name: /^PED-\d+$/ })).toBeVisible();
  await expect(page.getByText("Aprovado", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Faturar pedido" })).toBeVisible();
  // O NF marcado no editor chegou ao pedido e a ficha permite mudar depois.
  await expect(page.locator("#pedido-com-nf")).toBeChecked();

  // 8. Aprovação de verdade: um pedido em `em_analise` (fora do teto, papel
  // menor que manager, ou seja, o estado que a fila de aprovação usa) é
  // aprovado pela tela.
  const emAnalise = await page.request.post("/api/v1/commercial-orders", {
    data: {
      cliente_nome: cliente,
      status: "em_analise",
      origem: "vendedor",
      desconto_cents: 0,
      frete_cents: 0,
      itens: [{ product_id: produtoId, quantidade: 1, preco_unit_cents: 4990 }],
    },
  });
  expect(emAnalise.status(), "não deu para criar o pedido em análise").toBe(201);
  const idEmAnalise = ((await emAnalise.json()) as { data: { id: string } }).data.id;

  await page.goto(`/app/pedidos/${idEmAnalise}`);
  await expect(page.getByText("Em análise", { exact: true }).first()).toBeVisible({
    timeout: 20_000,
  });
  await page.getByRole("button", { name: "Aprovar pedido" }).click();
  await expect(page.getByText("Aprovado", { exact: true }).first()).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByRole("button", { name: "Faturar pedido" })).toBeVisible();
});

/**
 * BARRA DE AÇÃO DO EDITOR (#1033) — visível no fim do formulário, nas quatro
 * larguras do aceite, com um único "Gerar pedido" no DOM.
 *
 * O pedido do dono era preencher tudo e ter de voltar ao topo para concluir.
 * A régua: rolar até o último campo, a barra continuar na tela com contagem e
 * total corretos, as TRÊS ações (Visualizar, Salvar orçamento, Gerar pedido)
 * dentro do viewport e sem overflow. Abaixo de lg a barra é `fixed` (rota sem
 * dock por desenho — `SEM_DOCK` em MobileDock); de lg para cima é o rodapé
 * `shrink-0` da coluna, sempre visível no topo/meio/fim.
 */
test("editor de pedido — barra de ação visível e clicável em 390/768/1024/1440, um primário só", async ({
  page,
}) => {
  const carimbo = Date.now();
  const codigo = `BV${carimbo}`;
  const cliente = `Cliente Barra Venda ${carimbo}`;
  const condicaoE2E = "À vista (e2e)";

  await page.addInitScript(() => window.localStorage.removeItem("pedido-rascunho"));
  await loginComoAdmin(page, lerCreds());

  const produto = await page.request.post("/api/v1/products", {
    data: {
      codigo,
      nome: `Produto Barra Venda ${carimbo}`,
      preco_cents: 4990,
      controla_estoque: false,
    },
  });
  expect(produto.status(), "não deu para criar o produto de teste").toBe(201);

  const contato = await page.request.post("/api/v1/contacts", {
    data: { display_name: cliente, source: "manual" },
  });
  expect(contato.status(), "não deu para criar o contato de teste").toBe(201);

  const condicao = await page.request.post("/api/v1/payment-methods", {
    data: {
      tipo: "prazo",
      codigo: `e2e_avista_${carimbo}`,
      nome: condicaoE2E,
      dias_prazo: 0,
      ativo: true,
    },
  });
  expect(condicao.status(), "não deu para criar a condição de pagamento").toBe(200);

  await page.goto("/app/pedidos/novo");
  await expect(page.getByRole("heading", { level: 1, name: /novo pedido/i })).toBeVisible({
    timeout: 20_000,
  });
  await page.locator("#busca-cliente").fill(cliente);
  await page.getByRole("button", { name: new RegExp(cliente) }).click();
  await page.locator("#busca-produto").fill(codigo);
  await page.getByRole("option", { name: new RegExp(codigo) }).click();
  await expect(page.getByRole("spinbutton", { name: "Quantidade" })).toBeVisible();

  const barra = page.getByTestId("barra-acoes-pedido");
  const gerar = page.getByRole("button", { name: /^Gerar pedido$/ });
  const salvar = barra.getByRole("button", { name: "Salvar orçamento" });

  // O total e a contagem saem de graça da mesma linha de 1 item.
  await expect(barra).toContainText("1 item · 1 un");
  await expect(barra).toContainText("R$ 49,90");
  // O resumo sticky fica com a quebra; o total não se repete nele.
  await expect(page.locator("#resumo").getByText("Total", { exact: true })).toHaveCount(0);
  // No cabeçalho ficam só as duas ações que NÃO concluem.
  await expect(page.getByRole("button", { name: "Enviar" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Mais opções" })).toBeVisible();

  const main = page.locator("main");
  const larguras = [
    { nome: "390", width: 390, height: 844 },
    { nome: "768", width: 768, height: 1024 },
    { nome: "1024", width: 1024, height: 768 },
    { nome: "1440", width: 1440, height: 900 },
  ] as const;

  for (const vp of larguras) {
    await page.setViewportSize({ width: vp.width, height: vp.height });

    // Um só no DOM: o primário não foi duplicado nem escondido.
    await expect(gerar, `${vp.nome}: "Gerar pedido" não é único`).toHaveCount(1);
    await expect(barra, `${vp.nome}: a barra sumiu`).toBeVisible();
    await expect(gerar, `${vp.nome}: o primário sumiu`).toBeVisible();
    await expect(gerar, `${vp.nome}: o primário está desabilitado`).toBeEnabled();
    await expect(salvar, `${vp.nome}: salvar sumiu`).toBeVisible();
    await expect(salvar, `${vp.nome}: salvar desabilitado`).toBeEnabled();

    // Rola até o último campo do formulário — é onde o vendedor termina.
    await page.locator("#obs-interna").scrollIntoViewIfNeeded();
    await page.waitForTimeout(150);

    const [barraBox, gerarBox] = [await barra.boundingBox(), await gerar.boundingBox()];
    expect(barraBox, `${vp.nome}: barra sem caixa`).not.toBeNull();
    expect(gerarBox, `${vp.nome}: botão sem caixa`).not.toBeNull();
    expect(gerarBox!.height, `${vp.nome}: alvo de toque < 44 px`).toBeGreaterThanOrEqual(44);
    expect(barraBox!.y, `${vp.nome}: barra acima do viewport`).toBeGreaterThanOrEqual(0);
    expect(
      barraBox!.y + barraBox!.height,
      `${vp.nome}: barra passa do viewport`,
    ).toBeLessThanOrEqual(vp.height + 1);
    expect(
      gerarBox!.y + gerarBox!.height,
      `${vp.nome}: botão fora do viewport`,
    ).toBeLessThanOrEqual(vp.height + 1);
    const overflow = await barra.evaluate((el) => ({
      sw: el.scrollWidth,
      cw: el.clientWidth,
    }));
    expect(overflow.sw, `${vp.nome}: a barra estoura na horizontal`).toBeLessThanOrEqual(
      overflow.cw + 1,
    );
    for (const botao of [barra.getByRole("button", { name: "Visualizar" }), salvar, gerar]) {
      const box = await botao.boundingBox();
      expect(box!.x, `${vp.nome}: botão começa fora`).toBeGreaterThanOrEqual(-1);
      expect(box!.x + box!.width, `${vp.nome}: botão passa da borda`).toBeLessThanOrEqual(
        vp.width + 1,
      );
    }

    // "Clicável" medido por hit-test, sem concluir o pedido ainda: se houver
    // overlay (dock, sidebar, diálogo) o trial falha.
    await gerar.click({ trial: true });

    if (vp.nome === "390") {
      // A rota esconde o dock por desenho (SEM_DOCK): a barra senta no rodapé
      // com a safe-area. Se o dock existir no futuro, a barra tem de ficar
      // acima dele.
      const dock = page.locator('nav[aria-label="Navegação rápida"]');
      if (await dock.isVisible()) {
        const dockBox = await dock.boundingBox();
        expect(barraBox!.y + barraBox!.height).toBeLessThanOrEqual(dockBox!.y - 8);
      }
      // O "Visualizar" vira ícone 44×44 no celular para o primário caber.
      const visualizar = barra.getByRole("button", { name: "Visualizar" });
      const visualizarBox = await visualizar.boundingBox();
      expect(visualizarBox!.width, "Visualizar < 44 px").toBeGreaterThanOrEqual(44);
      expect(visualizarBox!.height, "Visualizar < 44 px").toBeGreaterThanOrEqual(44);
    } else if (vp.width >= 1024) {
      // De lg para cima a barra é o rodapé da coluna (layout real), não sticky:
      // não cobre a sidebar e não depende de base para grudar.
      const posicao = await barra.evaluate((el) => getComputedStyle(el).position);
      expect(posicao, `${vp.nome}: a barra devia estar no layout`).toBe("static");
      const [alvoBox, mainBox] = [barraBox!, await main.boundingBox()];
      expect(alvoBox.x, `${vp.nome}: a barra cobre a sidebar`).toBeGreaterThanOrEqual(
        mainBox!.x - 1,
      );
      expect(
        alvoBox.x + alvoBox.width,
        `${vp.nome}: a barra passa do conteúdo`,
      ).toBeLessThanOrEqual(mainBox!.x + mainBox!.width + 1);
    }

    await page.screenshot({
      path: test.info().outputPath(`barra-acoes-${vp.nome}.png`),
      fullPage: false,
    });
  }

  // A prévia continua acima da barra e não grava nada.
  await page.getByRole("button", { name: "Visualizar" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Prévia do pedido" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // Clicar no fim do formulário conclui como hoje: mesmo envio e redirect.
  // De volta ao 390, que é onde a barra é fixed e o dedo é o ponteiro.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("#obs-interna").scrollIntoViewIfNeeded();
  await page.waitForTimeout(150);
  const rolagemAntes = await main.evaluate((el) => el.scrollTop);
  expect(rolagemAntes, "o teste precisa estar no fim do formulário").toBeGreaterThan(0);
  await expect(gerar).toBeVisible();
  await gerar.click();

  const toast = page.locator("[data-sonner-toast]").filter({ hasText: "Pedido criado" }).first();
  await expect(toast).toBeVisible({ timeout: 30_000 });
  await page.waitForURL((url) => url.pathname === "/app/pedidos", { timeout: 20_000 });
});

/**
 * PRIMEIRO PAINT DA BARRA (#3.2.6) — sem interação.
 *
 * O dono viu a barra "meio cortada" ao entrar em /app/pedidos/novo. No 390 ela
 * é fixed e senta no rodapé do visualViewport (chrome/teclado). O Playwright
 * não modela a chrome do navegador; aqui se prova o que é possível no viewport:
 * a barra inteira, sem overflow e sem NF. A chrome em si é provada no unit de
 * `_barra.test.tsx` (visualViewport com 60 px de faixa) e fica declarada como
 * dependente de aparelho real no PR.
 */
test("editor de pedido — primeiro paint em 390: barra inteira e sem NF", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loginComoAdmin(page, lerCreds());
  await page.goto("/app/pedidos/novo");
  await expect(page.getByRole("heading", { level: 1, name: /novo pedido/i })).toBeVisible({
    timeout: 20_000,
  });

  // Escopo em #conteudo: o segmento hidden do streaming SSR do React 19
  // (`<div hidden id="S:N">`) pode conter uma cópia transitória da barra fora
  // do main durante a hidratação no CI lento; o getByTestId global resolvia
  // os dois nós (strict mode violation). A cópia oculta não é vista nem focável.
  const barra = page.locator("#conteudo").getByTestId("barra-acoes-pedido");
  await expect(barra).toHaveCount(1);
  await expect(barra).toBeVisible();
  // Sem NF na barra: o controle foi para Detalhes.
  await expect(barra).not.toContainText("Com NF");
  await expect(barra).not.toContainText("Este pedido é com NF");

  const box = await barra.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height, "a barra passa do viewport no primeiro paint").toBeLessThanOrEqual(
    844 + 1,
  );
  const larguras = await page.evaluate(() => ({
    doc: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
    viewport: window.innerWidth,
  }));
  expect(larguras.doc).toBeLessThanOrEqual(larguras.viewport);
  expect(larguras.body).toBeLessThanOrEqual(larguras.viewport);
  const overflow390 = await barra.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth }));
  expect(overflow390.sw).toBeLessThanOrEqual(overflow390.cw + 1);
  for (const nome of ["Visualizar", "Salvar orçamento", "Gerar pedido"]) {
    const b = await barra.getByRole("button", { name: nome }).boundingBox();
    expect(b!.x + b!.width, `${nome} passa da borda no 390`).toBeLessThanOrEqual(390 + 1);
    expect(b!.height, `${nome} < 44 px`).toBeGreaterThanOrEqual(44);
  }

  // PRIMEIRO PAINT: sem interação e sem rolagem.
  await page.screenshot({
    path: test.info().outputPath("barra-primeiro-paint-390.png"),
  });

  // Controle de NF alcançável em Detalhes, acima da barra.
  const nf = page.locator("#conteudo").locator("#exige-nf");
  await nf.scrollIntoViewIfNeeded();
  await expect(nf).toBeVisible();
  await expect(page.locator("#conteudo").getByLabel("Este pedido é com NF")).toBeVisible();
  const nfBox = await nf.boundingBox();
  expect(nfBox!.y + nfBox!.height).toBeLessThanOrEqual(box!.y);
  await page.screenshot({
    path: test.info().outputPath("nf-em-detalhes-390.png"),
  });

  // Desktop: a barra é o rodapé da coluna (layout real) e fica inteira no
  // topo, no meio e no fim da rolagem — o defeito era justamente não ter base
  // para o sticky e ficar abaixo da dobra.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app/pedidos/novo");
  await expect(page.getByRole("heading", { level: 1, name: /novo pedido/i })).toBeVisible();
  const grade = page.locator('#conteudo div[class*="lg:overflow-y-auto"]');
  const barraTopo = await barra.boundingBox();
  expect(barraTopo).not.toBeNull();
  expect(barraTopo!.y).toBeGreaterThanOrEqual(0);
  expect(barraTopo!.y + barraTopo!.height).toBeLessThanOrEqual(900 + 1);
  await page.screenshot({
    path: test.info().outputPath("barra-primeiro-paint-1440.png"),
  });
  for (const fracao of [0.5, 1]) {
    await grade.evaluate((el, f) => {
      el.scrollTop = (el.scrollHeight - el.clientHeight) * f;
    }, fracao);
    await page.waitForTimeout(150);
    await expect(barra).toBeVisible();
    const b = await barra.boundingBox();
    expect(b!.y, "a barra mudou de posição ao rolar").toBeCloseTo(barraTopo!.y, 0);
    expect(b!.y + b!.height, "a barra sai do viewport ao rolar").toBeLessThanOrEqual(900 + 1);
  }
  await page.screenshot({
    path: test.info().outputPath("barra-1440-fim.png"),
  });
});

/**
 * B1 — SALVAR ORÇAMENTO NA BARRA, O MESMO CAMINHO DO MENU.
 *
 * A ação chama `comEnvio("rascunho")`, a mesma função do item "Salvar
 * orçamento" do menu "Mais opções": mesmos campos, mesmo POST, mesmo destino.
 * O pedido nasce em rascunho — a ficha mostra "Em orçamento".
 */
test("editor de pedido — Salvar orçamento na barra grava rascunho como o menu", async ({ page }) => {
  const carimbo = Date.now();
  const codigo = `BS${carimbo}`;
  const cliente = `Cliente Barra Salvar ${carimbo}`;

  await page.addInitScript(() => window.localStorage.removeItem("pedido-rascunho"));
  await loginComoAdmin(page, lerCreds());

  const produto = await page.request.post("/api/v1/products", {
    data: {
      codigo,
      nome: `Produto Barra Salvar ${carimbo}`,
      preco_cents: 1990,
      controla_estoque: false,
    },
  });
  expect(produto.status(), await produto.text()).toBe(201);
  const contato = await page.request.post("/api/v1/contacts", {
    data: { display_name: cliente, source: "manual" },
  });
  expect(contato.status(), await contato.text()).toBe(201);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app/pedidos/novo");
  await expect(page.getByRole("heading", { level: 1, name: /novo pedido/i })).toBeVisible({
    timeout: 20_000,
  });
  await page.locator("#busca-cliente").fill(cliente);
  await page.getByRole("button", { name: new RegExp(cliente) }).click();
  await page.locator("#busca-produto").fill(codigo);
  await page.getByRole("option", { name: new RegExp(codigo) }).click();
  await expect(page.getByRole("spinbutton", { name: "Quantidade" })).toBeVisible();

  await page.getByTestId("barra-acoes-pedido").getByRole("button", { name: "Salvar orçamento" }).click();

  const toast = page.locator("[data-sonner-toast]").filter({ hasText: "Pedido criado" }).first();
  await expect(toast).toBeVisible({ timeout: 30_000 });
  const numero = ((await toast.textContent()) ?? "").match(/PED-\d+/)?.[0];
  expect(numero, "o toast devolve o número do pedido").toBeTruthy();
  await page.waitForURL((url) => url.pathname === "/app/pedidos", { timeout: 20_000 });

  // Rascunho de verdade: a ficha do pedido criado mostra "Em orçamento".
  await page.getByRole("textbox", { name: "Buscar" }).fill(numero!);
  await expect(page.locator(".animate-pulse")).toHaveCount(0, { timeout: 20_000 });
  await page.getByRole("link", { name: numero!, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: /^PED-\d+$/ })).toBeVisible();
  await expect(page.getByText("Em orçamento", { exact: true }).first()).toBeVisible();
});
