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
  expect(texto, "o PDF carrega o rótulo Em orçamento").toMatch(/Em\s+orçamento/);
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

    // Sem rolagem horizontal: o defeito media 429 px num viewport de 390.
    const medidas = await page.evaluate(() => ({
      doc: document.documentElement.scrollWidth,
      body: document.body.scrollWidth,
      viewport: window.innerWidth,
    }));
    expect(medidas.doc, `scrollWidth ${medidas.doc} > ${medidas.viewport}`).toBeLessThanOrEqual(
      medidas.viewport,
    );
    expect(medidas.body).toBeLessThanOrEqual(medidas.viewport);

    // O rótulo do grupo não pode colapsar em "2..": "Hoje" inteiro, e o
    // resumo com a parcela de orçamento visível.
    await expect(grupo.locator("span.sm\\:hidden").first()).toHaveText(/hoje/i);
    await expect(grupo.getByText(/orçamento/i).first()).toBeVisible();
  });
});
