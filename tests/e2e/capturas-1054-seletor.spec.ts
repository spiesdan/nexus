import { expect, test } from "@playwright/test";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";

/**
 * PROVA VISUAL DO SELETOR DE CLIENTE (3.2.8) — no CI, sem build local.
 *
 * Escolhe um contato num termo que também tem resultado remoto e deixa a
 * captura no artifact `playwright-report`: a lista fechada depois do clique,
 * com o cliente escolhido visível no campo.
 */
test.setTimeout(180_000);

test("captura — seletor de cliente fecha ao escolher", async ({ page }) => {
  await loginComoAdmin(page, lerCreds());

  const nome = `Cliente Captura Seletor ${Date.now()}`;
  const contato = await page.request.post("/api/v1/contacts", {
    data: { display_name: nome, source: "manual" },
  });
  expect(contato.status(), await contato.text()).toBe(201);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app/pedidos/novo");
  await expect(page.getByRole("heading", { level: 1, name: /novo pedido/i })).toBeVisible({
    timeout: 20_000,
  });

  await page.locator("#busca-cliente").fill(nome);
  await page.getByRole("button", { name: new RegExp(nome) }).click();

  // A opção não fica na tela: a lista fechou.
  await expect(page.getByRole("button", { name: new RegExp(nome) })).toHaveCount(0);
  const captura = await page.screenshot({ fullPage: false });
  await test.info().attach("seletor-cliente-fechado-1440.png", {
    body: captura,
    contentType: "image/png",
  });
  await page.screenshot({
    path: test.info().outputPath("seletor-cliente-fechado-1440.png"),
    fullPage: false,
  });
});
