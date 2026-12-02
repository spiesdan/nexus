import { expect, test } from "@playwright/test";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";

/**
 * PROVA VISUAL DA BARRA (3.2.8) — no CI, sem build local.
 *
 * Com um cliente e um produto de verdade, a barra mostra item/total e as três
 * ações; a captura vai no artifact do job e2e, no primeiro paint de 1440 e 390.
 */
test.setTimeout(180_000);

test("captura — barra do editor com dado nas duas larguras", async ({ page }) => {
  await loginComoAdmin(page, lerCreds());

  const ts = Date.now();
  const codigo = `CB${ts}`;
  const nome = `Cliente Captura Barra ${ts}`;
  const produto = await page.request.post("/api/v1/products", {
    data: { codigo, nome: `Produto Captura Barra ${ts}`, preco_cents: 4990, controla_estoque: false },
  });
  expect(produto.status(), await produto.text()).toBe(201);
  const contato = await page.request.post("/api/v1/contacts", {
    data: { display_name: nome, source: "manual" },
  });
  expect(contato.status(), await contato.text()).toBe(201);

  await page.goto("/app/pedidos/novo");
  await expect(page.getByRole("heading", { level: 1, name: /novo pedido/i })).toBeVisible({
    timeout: 20_000,
  });
  await page.locator("#busca-cliente").fill(nome);
  await page.getByRole("button", { name: new RegExp(nome) }).click();
  await page.locator("#busca-produto").fill(codigo);
  await page.getByRole("option", { name: new RegExp(codigo) }).click();
  await expect(page.getByRole("spinbutton", { name: "Quantidade" })).toBeVisible();

  const barra = page.getByTestId("barra-acoes-pedido");
  await expect(barra).toContainText("1 itens · 1 un");
  for (const vp of [
    { nome: "1440", width: 1440, height: 900 },
    { nome: "390", width: 390, height: 844 },
  ]) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.waitForTimeout(150);
    await expect(barra).toBeVisible();
    const captura = await page.screenshot({ fullPage: false });
    await test.info().attach(`barra-editor-${vp.nome}.png`, {
      body: captura,
      contentType: "image/png",
    });
    await page.screenshot({
      path: test.info().outputPath(`barra-editor-${vp.nome}.png`),
      fullPage: false,
    });
  }
});
