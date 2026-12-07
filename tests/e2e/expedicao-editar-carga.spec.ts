import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";
import { rotuloDoPedido, semearPedido, semearProduto } from "./helpers/pedidos";

test.setTimeout(300_000);

/** Carga em montagem com um pedido de controle; devolve o id. */
async function criarCarga(page: Page, carimbo: number): Promise<string> {
  const produtoId = await semearProduto(page, `Produto Editar ${carimbo}`);
  const pedido = await semearPedido(page, `Controle Editar ${carimbo}`, { produtoId });
  const criar = await page.request.post("/api/v1/shipments", {
    data: { order_ids: [pedido.id] },
  });
  expect(criar.status(), `não criou a carga (${rotuloDoPedido(pedido.numero)})`).toBe(201);
  return ((await criar.json()) as { data: { id: string } }).data.id;
}

async function entrar(page: Page, email: string): Promise<void> {
  const creds = lerCreds();
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: /entrar/i }).click();
  await page.waitForURL(/\/app\//, { timeout: 60_000 });
}

test("Editar: placa e motorista refletem no cabeçalho sem reload", async ({ page }) => {
  const carimbo = Date.now();
  await loginComoAdmin(page, lerCreds());
  const cargaId = await criarCarga(page, carimbo);
  await page.goto(`/app/expedicao/${cargaId}`);

  const editar = page.getByTestId("editar-carga");
  await expect(editar).toBeVisible({ timeout: 30_000 });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({
    path: test.info().outputPath("editar-1440.png"),
    fullPage: false,
  });

  await editar.click();
  await page.locator("#carga-placa").fill("ABC1D23");
  await page.locator("#carga-veiculo").fill("Fiorino branca");
  await page.locator("#carga-motorista").fill(`Motorista Editar ${carimbo}`);
  await page.getByRole("button", { name: /^Salvar$/ }).click();

  const cabecalho = page.locator("[data-carga-header]");
  await expect(cabecalho).toContainText("ABC-1D23", { timeout: 20_000 });
  await expect(cabecalho).toContainText(`Motorista Editar ${carimbo}`);
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(editar).toBeVisible();
  const alvo = await editar.boundingBox();
  expect(alvo?.height ?? 0, "Editar 390 abaixo de 44px").toBeGreaterThanOrEqual(44);
  expect(alvo?.width ?? 0, "Editar 390 abaixo de 44px").toBeGreaterThanOrEqual(44);
  await page.screenshot({
    path: test.info().outputPath("editar-390.png"),
    fullPage: false,
  });
});

test("permissão: agent não edita concluída; manager edita", async ({ page }) => {
  const carimbo = Date.now();
  await loginComoAdmin(page, lerCreds());
  const cargaId = await criarCarga(page, carimbo);

  // O fluxo de concluir exige desfecho de todos os itens; aqui a permissão é
  // o que se mede, então a carga é encerrada direto no banco de teste.
  const db = new Client({ connectionString: process.env.SUPABASE_DB_URL });
  await db.connect();
  try {
    await db.query("update shipments set status = 'concluida', finished_at = now() where id = $1", [
      cargaId,
    ]);
  } finally {
    await db.end();
  }

  await entrar(page, lerCreds().users.agent!.email);
  await page.goto(`/app/expedicao/${cargaId}`);
  await expect(page.locator("[data-carga-header]")).toContainText("Concluída", {
    timeout: 30_000,
  });
  await expect(page.getByTestId("editar-carga")).toHaveCount(0);

  await page.context().clearCookies();
  await entrar(page, lerCreds().users.manager!.email);
  await page.goto(`/app/expedicao/${cargaId}`);
  const editar = page.getByTestId("editar-carga");
  await expect(editar).toBeVisible({ timeout: 30_000 });

  await editar.click();
  await page.locator("#carga-motorista").fill(`Motorista Manager ${carimbo}`);
  await page.getByRole("button", { name: /^Salvar$/ }).click();
  await expect(page.locator("[data-carga-header]")).toContainText(`Motorista Manager ${carimbo}`, {
    timeout: 20_000,
  });
});
