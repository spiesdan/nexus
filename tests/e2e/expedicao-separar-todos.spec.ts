import { expect, test } from "@playwright/test";

import {
  placaDoCarimbo,
  preencherEquipeNaNovaCarga,
  semearContatoComEndereco,
} from "./helpers/expedicao";
import { lerCreds, loginComoAdmin } from "./helpers/login-admin";
import { rotuloDoPedido, semearPedido, semearProduto } from "./helpers/pedidos";

test.setTimeout(300_000);
test.use({ viewport: { width: 1440, height: 900 } });

/**
 * SEPARAR TODOS — o gesto da doca numa carga montando.
 *
 * A rota PATCH /orders/separacao existe desde o #984 e marca só quem está
 * pendente. A tela só tinha o checkbox por pedido. Aqui se prova o botão em
 * uma carga com 2 pedidos sem separar: um clique (mesmo disparado duas vezes
 * no mesmo tique) vira UM PATCH, o toast diz quantos foram separados e a
 * recarga deixa "tudo conferido" sem o botão.
 */
test("expedição: separa a carga inteira com um clique e sem duplo envio", async ({ page }) => {
  const carimbo = Date.now();
  const sufixo = String(carimbo).slice(-6);
  await loginComoAdmin(page, lerCreds());
  const produtoId = await semearProduto(page, `Produto Separar ${sufixo}`);

  const pedidos: { id: string; numero: number }[] = [];
  for (const qual of ["A", "B"]) {
    const cliente = `Cliente Separar ${qual} ${sufixo}`;
    const contactId = await semearContatoComEndereco(page, cliente);
    pedidos.push(await semearPedido(page, cliente, { produtoId, contactId }));
  }

  await page.goto("/app/expedicao");
  await page.getByRole("link", { name: "Nova carga" }).click();
  await page.waitForURL(/\/app\/expedicao\/nova$/);
  for (const pedido of pedidos) {
    await page
      .locator("label")
      .filter({ hasText: rotuloDoPedido(pedido.numero) })
      .getByRole("checkbox")
      .check();
  }
  await preencherEquipeNaNovaCarga(page, {
    placa: placaDoCarimbo(carimbo),
    motorista: `Motorista Separar ${sufixo}`,
  });
  await page.getByRole("button", { name: /^Confirmar carga/ }).click();
  await page.waitForURL(/\/app\/expedicao\/[0-9a-f-]+$/, { timeout: 30_000 });

  // O botão e a pendência "N sem separar" vivem no Resumo da carga; a ficha
  // abre em "Pedidos e paradas", onde esse texto não existe. Medir no lugar
  // errado daria "não achei" e culparia a tela.
  const urlDaCarga = page.url();
  await page.goto(`${urlDaCarga}/resumo`);
  await expect(page.getByRole("heading", { name: /Resumo da carga/ })).toBeVisible({
    timeout: 30_000,
  });

  const botao = page.getByTestId("separar-todos");
  await expect(botao, "a carga montando com 2 pendentes mostra o botão").toBeVisible({
    timeout: 30_000,
  });
  await expect(botao).toBeEnabled();
  await expect(page.getByText("2 sem separar")).toBeVisible();

  let patches = 0;
  page.on("request", (req) => {
    if (
      req.method() === "PATCH" &&
      /\/api\/v1\/shipments\/[0-9a-f-]+\/orders\/separacao$/.test(new URL(req.url()).pathname)
    ) {
      patches += 1;
    }
  });

  // Dois cliques no MESMO tique: a trava síncrona tem de segurar o segundo.
  await page.evaluate(() => {
    const el = document.querySelector('[data-testid="separar-todos"]');
    if (el instanceof HTMLButtonElement) {
      el.click();
      el.click();
    }
  });

  await expect(page.getByText("2 pedidos separados.")).toBeVisible({ timeout: 30_000 });
  await expect(botao).toHaveCount(0);
  await expect(page.getByText("tudo conferido")).toBeVisible();
  expect(patches, "dois cliques no mesmo tique continuam sendo um PATCH").toBe(1);

  await page.screenshot({
    path: test.info().outputPath("separar-todos-1440.png"),
    fullPage: false,
  });
});
