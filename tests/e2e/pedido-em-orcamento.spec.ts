import { expect, test } from "@playwright/test";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";
import { extractPdfText } from "@/lib/ai/rag/extractors/pdf";

import { semearContato, semearPedido, semearProduto } from "./helpers/pedidos";

test.setTimeout(300_000);

/**
 * O PEDIDO NASCE EM ORÇAMENTO — E A TELA DIZ ISSO EM TODAS AS PORTAS.
 *
 * Mede o caminho do vendedor: novo pedido → "Salvar orçamento" → a linha com
 * a pill "Em orçamento" → o filtro de status acha → a ficha diz o mesmo. A
 * palavra "Rascunho" não volta como estado; ela só existe para a cópia local
 * do navegador (outro objeto).
 */
test("pedido salvo como orçamento aparece com o rótulo em lista, filtro e ficha", async ({
  page,
}) => {
  const carimbo = Date.now();
  const cliente = `Cliente Orcamento ${carimbo}`;
  const produtoNome = `Produto Orcamento ${carimbo}`;

  await page.addInitScript(() => {
    for (let i = window.localStorage.length - 1; i >= 0; i--) {
      const chave = window.localStorage.key(i);
      if (chave?.startsWith("pedido-rascunho")) window.localStorage.removeItem(chave);
    }
  });
  await loginComoAdmin(page, lerCreds());
  await semearProduto(page, produtoNome);
  await semearContato(page, cliente);

  await page.goto("/app/pedidos/novo");
  await expect(page.getByRole("heading", { level: 1, name: /novo pedido/i })).toBeVisible({
    timeout: 30_000,
  });
  await page.locator("#busca-cliente").fill(cliente);
  await page.getByRole("button", { name: new RegExp(cliente) }).click();
  await page.locator("#busca-produto").fill(produtoNome);
  await page.getByRole("option", { name: new RegExp(produtoNome) }).click();

  const esperaPost = page.waitForResponse(
    (r) =>
      /\/api\/v1\/commercial-orders$/.test(new URL(r.url()).pathname) &&
      r.request().method() === "POST",
    { timeout: 60_000 },
  );
  await page.getByRole("button", { name: /mais opções/i }).click();
  await page.locator('[data-testid="salvar-rascunho"]').click();
  const resp = await esperaPost;
  expect(resp.status(), "Salvar orçamento grava o pedido como rascunho").toBe(201);
  const pedido = ((await resp.json()) as { data: { id: string; numero: number } }).data;
  const numero = `PED-${String(pedido.numero).padStart(4, "0")}`;

  // Lista: busca pelo número e a pill do estado.
  await page.goto("/app/pedidos");
  await page.getByRole("textbox", { name: "Buscar" }).fill(numero);
  await expect(page.locator(".animate-pulse")).toHaveCount(0, { timeout: 30_000 });
  const card = page.getByRole("link", { name: numero, exact: true });
  await expect(card, "o orçamento aparece na lista").toBeVisible({ timeout: 20_000 });
  // A pill do cartão, não a <option> do filtro (que também tem o texto).
  await expect(card.locator("xpath=..").getByText("Em orçamento")).toBeVisible();

  // Filtro: o status `rascunho` é o "Em orçamento" da lista e devolve o pedido.
  await page.getByRole("textbox", { name: "Buscar" }).fill("");
  await page.getByLabel("Status").selectOption("rascunho");
  await page.getByRole("textbox", { name: "Buscar" }).fill(numero);
  await expect(card).toBeVisible({ timeout: 20_000 });
  await expect(card.locator("xpath=..").getByText("Em orçamento")).toBeVisible();

  // Ficha: o mesmo estado, pela pill.
  await card.click();
  await page.waitForURL(/\/app\/pedidos\/[0-9a-f-]+/, { timeout: 20_000 });
  await expect(page.getByText("Em orçamento").first()).toBeVisible({ timeout: 20_000 });

  // Impressão: o PDF é a folha; o rótulo é o mesmo do mapa.
  const pdf = await page.request.get(`/api/v1/commercial-orders/pdf?ids=${pedido.id}`);
  expect(pdf.status(), "a impressão precisa existir").toBe(200);
  const texto = await extractPdfText(Buffer.from(await pdf.body()));
  // O papel acompanha o vocabulário: rascunho/em_analise titulam
  // "Orçamento Nº N" — o sufixo "· Em orçamento" saiu.
  expect(texto, "o PDF titula Orçamento no rascunho").toContain(`Orçamento Nº ${pedido.numero}`);
  expect(texto).not.toMatch(/Em\s+orçamento/);
});

test.describe("cabeçalho do dia em 390", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("não estoura a largura e o HOJE e o resumo ficam inteiros", async ({ page }) => {
    const carimbo = Date.now();
    await loginComoAdmin(page, lerCreds());
    const produtoId = await semearProduto(page, `Produto Header ${carimbo}`);
    await semearPedido(page, `Cliente Header ${carimbo}`, {
      produtoId,
      status: "rascunho",
      precoCents: 4990,
    });

    await page.goto("/app/pedidos");
    const grupo = page.locator("section[aria-label='Hoje']").first();
    await expect(grupo).toBeVisible({ timeout: 30_000 });

    // 390: o defeito media 429 px num viewport de 390.
    const medir = () =>
      page.evaluate(() => ({
        doc: document.documentElement.scrollWidth,
        body: document.body.scrollWidth,
        viewport: window.innerWidth,
      }));
    const m390 = await medir();
    expect(m390.doc, `scrollWidth ${m390.doc} > ${m390.viewport}`).toBeLessThanOrEqual(390);
    expect(m390.body).toBeLessThanOrEqual(390);

    // A data não colapsa: "Hoje" inteiro, largura > 0, sem reticências.
    const data = grupo.locator("span.sm\\:hidden").first();
    await expect(data).toHaveText(/hoje/i);
    await expect(data).not.toContainText("…");
    const dataBox = await data.boundingBox();
    expect(dataBox?.width ?? 0).toBeGreaterThan(0);

    // O resumo fica inteiro e dentro da borda.
    const resumo = grupo
      .locator("p")
      .filter({ hasText: /orçamento/i })
      .first();
    await expect(resumo).toBeVisible();
    const resumoBox = await resumo.boundingBox();
    expect((resumoBox?.x ?? 0) + (resumoBox?.width ?? 0)).toBeLessThanOrEqual(391);

    // A janela teórica do QA (640–700) e o tablet: a linha pode quebrar,
    // nunca estourar. 1440 segue em linha única.
    for (const [largura, altura] of [
      [640, 900],
      [768, 1024],
      [1440, 900],
    ] as const) {
      await page.setViewportSize({ width: largura, height: altura });
      await page.waitForTimeout(300);
      const m = await medir();
      expect(m.doc, `scrollWidth ${m.doc} > ${largura}`).toBeLessThanOrEqual(largura);
      expect(m.body).toBeLessThanOrEqual(largura);
    }

    const dataGrande = await grupo.locator("div").first().locator("p").first().boundingBox();
    const resumoGrande = await resumo.boundingBox();
    expect(Math.abs((dataGrande?.y ?? 0) - (resumoGrande?.y ?? 0))).toBeLessThan(8);
  });
});

test.describe("cabeçalho de Pedidos em 1024", () => {
  test.use({ viewport: { width: 1024, height: 768 } });

  test("subtítulo em 1 linha e ações na fileira própria; 1440 e 390 preservados", async ({
    page,
  }) => {
    const carimbo = Date.now();
    await loginComoAdmin(page, lerCreds());
    const produtoId = await semearProduto(page, `Produto Header 1024 ${carimbo}`);
    await semearPedido(page, `Cliente Header 1024 ${carimbo}`, {
      produtoId,
      status: "rascunho",
      precoCents: 4990,
    });

    await page.goto("/app/pedidos");
    const subtitulo = page.getByText("Os pedidos da loja, do orçamento à entrega.");
    await expect(subtitulo).toBeVisible({ timeout: 30_000 });
    const criar = page.getByText("Criar pedido").first();
    const importar = page.getByRole("button", { name: /Importar pedidos Mercos/ });

    for (const [largura, altura] of [
      [1024, 768],
      [1100, 800],
    ] as const) {
      await page.setViewportSize({ width: largura, height: altura });
      await page.waitForTimeout(300);
      const s = await subtitulo.boundingBox();
      expect(s?.height ?? 0, `subtítulo com ${s?.height}px em ${largura}`).toBeLessThanOrEqual(24);
      const a = await criar.boundingBox();
      const i = await importar.boundingBox();
      expect(a?.y ?? 0).toBeGreaterThanOrEqual((s?.y ?? 0) + (s?.height ?? 0) - 1);
      expect(Math.abs((a?.y ?? 0) - (i?.y ?? 0))).toBeLessThan(8);
    }

    // 1440: título e ações como hoje, na mesma linha.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(300);
    const s1440 = await subtitulo.boundingBox();
    expect(s1440?.height ?? 0).toBeLessThanOrEqual(24);
    const a1440 = await criar.boundingBox();
    expect(a1440?.y ?? 0).toBeLessThan(s1440?.y ?? 0);

    // 390: não regride o #1023.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    const largura = await page.evaluate(() =>
      Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
    );
    expect(largura).toBeLessThanOrEqual(390);
  });
});
