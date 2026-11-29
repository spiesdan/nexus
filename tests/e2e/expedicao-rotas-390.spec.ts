import { expect, test, type Locator, type Page } from "@playwright/test";

import { placaDoCarimbo } from "./helpers/expedicao";
import { lerCreds } from "./helpers/login-admin";
import { semearContato, semearPedido, semearProduto } from "./helpers/pedidos";

test.setTimeout(300_000);

/**
 * AS TRÊS QUEBRAS DE 390 NA ABA DE ROTAS (#1026).
 *
 * A primeira medição de 390 do #1019 encontrou cinco quebras nesta tela. Duas
 * caíram no #1025 (cartão do vazio e faixa roxa pintando sobre o cabeçalho
 * `sticky`). Estas três são dívida anterior, sem regressão de ninguém:
 *
 *   A. A barra "Páginas da expedição" rolava na horizontal: "Fechamento"
 *      encostava na borda e "Modo entregador" começava fora da tela (x≈392).
 *   B. O aviso da "Próxima ação" e o botão dividiam a mesma faixa de 358px; o
 *      texto encolhia a ~215px e encostava no botão.
 *   C. O rodapé do planejamento podia ficar atrás do dock fixo, sobretudo no
 *      iPhone, onde o dock cresce com `safe-area-inset-bottom`.
 *
 * A régua é a da issue: A por `scrollWidth`/`clientWidth` do nav e retângulos
 * dos rótulos; B e C por `getBoundingClientRect`. Falha se qualquer uma voltar.
 */

interface CargaEmRota {
  id: string;
  nomes: [string, string];
}

async function criarCargaEmRota(page: Page): Promise<CargaEmRota> {
  const carimbo = Date.now();
  const sufixo = String(carimbo).slice(-6);
  const produtoId = await semearProduto(page, `Produto 1026 ${sufixo}`);
  const nomes: [string, string] = [
    `Cliente EZE 004 A ${sufixo}`,
    `Cliente EZE 005 B ${sufixo}`,
  ];
  const contatos: string[] = [];
  for (let i = 0; i < 2; i += 1) {
    const contato = await semearContato(page, nomes[i]!);
    const patch = await page.request.patch(`/api/v1/contacts/${contato}`, {
      data: {
        logradouro: `Rua QA ${i}`,
        numero_end: `${100 + i}`,
        complemento: sufixo,
        bairro: "Centro",
        cidade: "Mafra",
        uf: "SC",
      },
    });
    expect(patch.status(), `endereço do contato ${i} não foi gravado`).toBe(200);
    contatos.push(contato);
  }

  const pedidos = [];
  for (let i = 0; i < 2; i += 1) {
    pedidos.push(await semearPedido(page, nomes[i]!, { produtoId, contactId: contatos[i]! }));
  }

  const criar = await page.request.post("/api/v1/shipments", {
    data: {
      placa: placaDoCarimbo(carimbo),
      veiculo_tipo: "HR",
      motorista_nome: `Motorista ${sufixo}`,
      order_ids: pedidos.map((p) => p.id),
    },
  });
  expect(criar.status(), "não deu para criar a carga de duas paradas").toBe(201);
  const id = ((await criar.json()) as { data: { id: string } }).data.id;

  // Sem separação e sem equipe a rota não sai do papel; a tela mede o estado
  // "em rota", que é onde a faixa mostra "Registrar desfecho" (§B).
  for (const pedido of pedidos) {
    const sep = await page.request.patch(`/api/v1/shipments/${id}/orders/${pedido.id}`, {
      data: { separado: true },
    });
    expect(sep.status(), `separação do pedido ${pedido.id} falhou`).toBe(200);
  }
  const iniciar = await page.request.post(`/api/v1/shipments/${id}/rota/iniciar`, { data: {} });
  expect(iniciar.status(), "a rota não iniciou: " + (await iniciar.text())).toBe(200);

  return { id, nomes };
}

async function abrirRota(page: Page, carga: CargaEmRota): Promise<void> {
  await page.goto(`/app/expedicao/${carga.id}/rota`);
  await expect(page.locator("#bancada-lista")).toBeVisible({ timeout: 120_000 });
  await expect(page.locator("#bancada-lista [data-chave]")).toHaveCount(2, { timeout: 120_000 });
  // A carga é nossa e tem duas paradas: o aviso "2 paradas em aberto" é a
  // prova de que o estado em rota carregou, não um esqueleto.
  await expect(page.getByText("2 paradas em aberto")).toBeVisible();
}

async function medida(locator: Locator) {
  const box = await locator.boundingBox();
  expect(box, `sem caixa para ${await locator.evaluate((el) => el.outerHTML.slice(0, 60))}`).not.toBeNull();
  return box!;
}

function intersecao(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): { largura: number; altura: number } {
  return {
    largura: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)),
    altura: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)),
  };
}

test.beforeEach(async ({ page }) => {
  // Manager: o Supabase local é compartilhado e outra sessão reenrola o TOTP
  // do admin no meio do run; o manager tem as mesmas permissões de expedição.
  const creds = lerCreds();
  await page.goto("/login");
  await page.locator("#email").fill(creds.users.manager!.email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: /entrar/i }).click();
  await page.waitForURL(/\/app\//, { timeout: 60_000 });
});

test("390: abas inteiras, aviso sem sobreposição e rodapé acima do dock", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const carga = await criarCargaEmRota(page);
  await abrirRota(page, carga);

  const nav = page.locator('nav[aria-label="Páginas da expedição"]');
  await expect(nav).toBeVisible();

  // ── A — nenhuma aba cortada e nenhuma atrás da outra ────────────────────
  const rolagemNav = await nav.evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
  }));
  expect(
    rolagemNav.scrollWidth,
    "a barra de páginas voltou a rolar na horizontal",
  ).toBeLessThanOrEqual(rolagemNav.clientWidth + 1);

  const navBox = await medida(nav);
  for (const rotulo of ["Resumo", "Pedidos e paradas", "Mapa e ordem", "Fechamento"]) {
    const aba = nav.getByRole("link", { name: rotulo, exact: true });
    await expect(aba, `aba ${rotulo} não está visível`).toBeVisible();
    const box = await medida(aba);
    expect(box.x, `aba ${rotulo} começa antes da barra`).toBeGreaterThanOrEqual(navBox.x - 0.5);
    expect(
      box.x + box.width,
      `aba ${rotulo} passa da borda da barra`,
    ).toBeLessThanOrEqual(navBox.x + navBox.width + 0.5);
    // `-mb-px` da aba sobrepõe a borda inferior do nav de propósito.
    expect(box.y + box.height, `aba ${rotulo} escapa por baixo`).toBeLessThanOrEqual(
      navBox.y + navBox.height + 1.5,
    );
  }
  // O atalho do motorista não cabe na barra em 390 sem esconder um rótulo:
  // ele mora na fileira de ações do cabeçalho, na mesma linha de 44px do
  // menu "…". Continua visível, alcançável e sem se sobrepor a nenhuma aba.
  const atalhoNaBarra = nav.getByRole("link", { name: "Motorista" });
  await expect(atalhoNaBarra, "o atalho voltou para a barra e empurra as abas").toBeHidden();
  const entregador = page.getByTestId("modo-motorista-390");
  await expect(entregador, "o atalho do motorista sumiu no celular").toBeVisible();
  const entregadorBox = await medida(entregador);
  expect(entregadorBox.x, "o atalho do motorista sai da tela").toBeGreaterThanOrEqual(0);
  expect(
    entregadorBox.x + entregadorBox.width,
    "o atalho do motorista passa da borda",
  ).toBeLessThanOrEqual(390 + 0.5);
  for (const rotulo of ["Resumo", "Pedidos e paradas", "Mapa e ordem", "Fechamento"]) {
    const abaBox = await medida(nav.getByRole("link", { name: rotulo, exact: true }));
    const cruzamento = intersecao(abaBox, entregadorBox);
    expect(
      cruzamento.largura * cruzamento.altura,
      `${rotulo} está atrás do atalho do motorista`,
    ).toBe(0);
  }

  // ── B — o aviso e o botão não se sobrepõem, e o texto aparece inteiro ───
  const faixa = page.getByTestId("proxima-acao");
  await expect(faixa).toBeVisible();
  const aviso = faixa.getByRole("status");
  const acao = faixa.getByRole("link", { name: "Registrar desfecho" });
  await expect(acao).toBeVisible();
  const [avisoBox, acaoBox] = [await medida(aviso), await medida(acao)];
  const cruzamento = intersecao(avisoBox, acaoBox);
  expect(
    cruzamento.largura * cruzamento.altura,
    `o botão "Registrar desfecho" intersecta o texto do aviso (${cruzamento.largura}×${cruzamento.altura})`,
  ).toBe(0);
  // A interseção zero sozinha não prova o conserto: no layout antigo os dois
  // ficavam lado a lado, sem cruzar, mas o texto era esmagado a ~215px. O
  // contrato no celular é o aviso na linha inteira e a ação abaixo dele.
  expect(
    acaoBox.y,
    "a ação deveria descer para baixo do aviso no celular",
  ).toBeGreaterThanOrEqual(avisoBox.y + avisoBox.height - 0.5);
  const faixaBox = await medida(faixa);
  expect(avisoBox.width, "o aviso não ocupa a linha inteira no celular").toBeGreaterThanOrEqual(
    faixaBox.width - 32 - 0.5,
  );
  const texto = await aviso.evaluate((el) => ({
    scrollHeight: el.scrollHeight,
    clientHeight: el.clientHeight,
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
    texto: el.textContent ?? "",
  }));
  expect(texto.scrollHeight, "o aviso está cortado na vertical").toBeLessThanOrEqual(
    texto.clientHeight + 1,
  );
  expect(texto.scrollWidth, "o aviso está cortado na horizontal").toBeLessThanOrEqual(
    texto.clientWidth + 1,
  );
  expect(texto.texto).toContain("2 paradas em aberto");
  expect(avisoBox.x + avisoBox.width, "o aviso passa da borda").toBeLessThanOrEqual(390 + 0.5);

  // ── C — no fim da página o último bloco fica acima do dock ─────────────
  const dock = page.locator('nav[aria-label="Navegação rápida"]');
  await expect(dock).toBeVisible();
  const posicaoDock = await dock.evaluate((el) => getComputedStyle(el).position);
  expect(posicaoDock, "o dock deixou de ser fixo").toBe("fixed");

  const ultimoBloco = page.locator("#bloco-mapa > div.space-y-4");
  // Duas rolagens: o painel de recuperação de endereços carrega depois e
  // aumenta a página; uma única rolagem pararia antes do fim real.
  for (let i = 0; i < 2; i += 1) {
    await page.evaluate(() => {
      const main = document.querySelector("main") as HTMLElement;
      main.scrollTop = main.scrollHeight;
    });
    await page.waitForTimeout(400);
  }
  const [blocoBox, dockBox] = [await medida(ultimoBloco), await medida(dock)];
  expect(blocoBox.y + blocoBox.height, "o rodapé do planejamento entra atrás do dock").toBeLessThanOrEqual(
    dockBox.y - 8,
  );

  // O iPhone mede 390 de largura e o dock cresce `safe-area-inset-bottom`
  // (~34px) — sem emulação, o Chromium mostra o dock de 57px e o defeito some
  // da régua. Com o padding injetado, o dock fica com ~91px e o respiro do
  // `main` cairia a 5px se a seção não tivesse a própria folga.
  await page.addStyleTag({
    content: 'nav[aria-label="Navegação rápida"] { padding-bottom: 34px; }',
  });
  await page.waitForTimeout(100);
  const [blocoComSafeArea, dockComSafeArea] = [await medida(ultimoBloco), await medida(dock)];
  expect(
    blocoComSafeArea.y + blocoComSafeArea.height,
    "com a safe area do iPhone, o rodapé encosta no dock",
  ).toBeLessThanOrEqual(dockComSafeArea.y - 8);

  // ── D — nenhum overflow horizontal na tela inteira ─────────────────────
  const larguras = await page.evaluate(() => ({
    doc: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
    viewport: window.innerWidth,
  }));
  expect(larguras.doc, "documentElement estourou o 390").toBeLessThanOrEqual(larguras.viewport);
  expect(larguras.body, "body estourou o 390").toBeLessThanOrEqual(larguras.viewport);

  await page.evaluate(() => {
    (document.querySelector("main") as HTMLElement).scrollTop = 0;
  });
  await page.screenshot({ path: "test-results/expedicao-rotas-390.png" });
});

test("768 e 1440: sem overflow e sem regressão das correções do #1025", async ({ page }) => {
  const carga = await criarCargaEmRota(page);

  for (const viewport of [
    { nome: "768", width: 768, height: 1024 },
    { nome: "1440", width: 1440, height: 900 },
  ]) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await abrirRota(page, carga);

    const larguras = await page.evaluate(() => ({
      doc: document.documentElement.scrollWidth,
      body: document.body.scrollWidth,
      viewport: window.innerWidth,
    }));
    expect(larguras.doc, `${viewport.nome}: documentElement estourou`).toBeLessThanOrEqual(
      larguras.viewport,
    );
    expect(larguras.body, `${viewport.nome}: body estourou`).toBeLessThanOrEqual(larguras.viewport);

    // #1025: o título da carga não pode voltar a ser coberto pelo cartão do mapa.
    const titulo = page.locator("h1").filter({ hasText: "Carga" }).first();
    await expect(titulo, `${viewport.nome}: título sumiu`).toBeVisible();
    await expect(page.getByTestId("proxima-acao")).toBeVisible();

    const nav = page.locator('nav[aria-label="Páginas da expedição"]');
    // De `sm` para cima o atalho volta para a barra, com o rótulo.
    await expect(nav.getByRole("link", { name: "Motorista" })).toBeVisible();
    const rolagemNav = await nav.evaluate((el) => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    }));
    expect(
      rolagemNav.scrollWidth,
      `${viewport.nome}: barra de páginas voltou a rolar`,
    ).toBeLessThanOrEqual(rolagemNav.clientWidth + 1);

    await page.screenshot({ path: `test-results/expedicao-rotas-${viewport.nome}.png` });
  }
});
