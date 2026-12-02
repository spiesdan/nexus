import { expect, test } from "@playwright/test";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";

/**
 * PROVA VISUAL DO ENVIO NO PÓS-ORÇAMENTO (3.2.8).
 *
 * Roda no CI (smoke de PR) e deixa a captura no artifact `playwright-report`:
 * pedido aprovado, diálogo aberto no envio direto, mensagem em PDF e SEM link
 * de aprovação. Nada de build local.
 */
test.setTimeout(180_000);

test("captura — ficha de pedido aprovado envia o PDF sem link", async ({ page }) => {
  await loginComoAdmin(page, lerCreds());

  const ts = Date.now();
  const produto = await page.request.post("/api/v1/products", {
    data: {
      codigo: `CAP${ts}`,
      nome: `Produto Captura ${ts}`,
      preco_cents: 4990,
      controla_estoque: false,
    },
  });
  expect(produto.status(), await produto.text()).toBe(201);
  const produtoId = ((await produto.json()) as { data: { id: string } }).data.id;

  const pedido = await page.request.post("/api/v1/commercial-orders", {
    data: {
      cliente_nome: `Cliente Captura ${ts}`,
      status: "aprovado",
      origem: "vendedor",
      desconto_cents: 0,
      frete_cents: 0,
      itens: [{ product_id: produtoId, quantidade: 1, preco_unit_cents: 4990 }],
    },
  });
  expect(pedido.status(), await pedido.text()).toBe(201);
  const pedidoId = ((await pedido.json()) as { data: { id: string } }).data.id;

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/app/pedidos/${pedidoId}`);
  await expect(page.getByRole("heading", { level: 1, name: /^PED-\d+$/ })).toBeVisible({
    timeout: 20_000,
  });

  await page.getByTestId("enviar-orcamento").click();
  await expect(page.getByTestId("orcamento-mensagem")).toBeVisible();
  await expect(page.getByText(/Aprove por aqui/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Copiar link" })).toHaveCount(0);
  const texto = await page.getByTestId("orcamento-mensagem").inputValue();
  expect(texto).toContain("em PDF");

  const captura = await page.screenshot({ fullPage: false });
  await test.info().attach("ficha-envio-pos-orcamento-1440.png", {
    body: captura,
    contentType: "image/png",
  });
  await page.screenshot({
    path: test.info().outputPath("ficha-envio-pos-orcamento-1440.png"),
    fullPage: false,
  });
});
