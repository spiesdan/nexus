import { expect, test } from "@playwright/test";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";
import { semearPedido, semearProduto } from "./helpers/pedidos";

test.use({ viewport: { width: 1440, height: 900 } });
test.setTimeout(300_000);

/**
 * SELECIONAR O DIA INTEIRO, COM O ESTADO MISTO NO CAMINHO.
 *
 * A visão de cartões agrupa por dia, mas não tinha como marcar o grupo: conferir
 * os pedidos de um dia custava um clique por pedido. O checkbox do cabeçalho do
 * dia passa a marcar/desmarcar só o que o título daquele grupo anuncia.
 *
 * A prova do estado misto é o que um seletor CSS não vê: com 1 de 3 marcados, o
 * checkbox do dia precisa de `indeterminate = true` — nem "nada marcado" nem
 * "tudo marcado". A contagem anunciada (`role=status`) acompanha.
 *
 * O recorte é o cliente único do teste: a suíte compartilha um banco e "Hoje"
 * tem pedidos de outras specs.
 */
test("selecionar o dia inteiro marca o grupo e passa pelo estado misto", async ({ page }) => {
  await loginComoAdmin(page, lerCreds());

  const carimbo = Date.now();
  const cliente = `Cliente Dia ${carimbo}`;
  const produtoId = await semearProduto(page, `Produto Dia ${carimbo}`);
  for (let i = 0; i < 3; i++) {
    await semearPedido(page, cliente, { produtoId, status: "em_analise" });
  }

  await page.goto("/app/pedidos");
  await page.getByPlaceholder(/Pedido, cliente, CNPJ/i).fill(cliente);
  await expect(page.getByText(/Mostrando 3 de/)).toBeVisible({ timeout: 30_000 });

  const grupo = page.locator('section[aria-label="Hoje"]');
  await expect(grupo, "o dia de hoje agrupa os três pedidos").toBeVisible();
  const caixas = grupo.getByRole("checkbox");
  await expect(caixas, "checkbox do dia + três linhas").toHaveCount(4);

  // A tela tem outros `role=status` (o recorte da lista, um live region vazio):
  // a contagem da seleção é a única que diz "selecionados".
  const contagem = page.getByRole("status").filter({ hasText: /selecionados/ });

  const doDia = caixas.first();
  await expect(doDia).not.toBeChecked();
  expect(await doDia.evaluate((el) => (el as HTMLInputElement).indeterminate)).toBe(false);

  // 1 de 3: estado misto.
  await caixas.nth(1).click();
  expect(
    await doDia.evaluate((el) => (el as HTMLInputElement).indeterminate),
    "marcar um pedido deixa o dia em estado misto",
  ).toBe(true);
  await expect(contagem).toHaveText(/1\s+selecionados/);

  // O dia inteiro de uma vez.
  await doDia.click();
  await expect(contagem).toHaveText(/3\s+selecionados/);
  expect(await doDia.evaluate((el) => (el as HTMLInputElement).indeterminate)).toBe(false);
  for (let i = 1; i <= 3; i++) {
    await expect(caixas.nth(i), `linha ${i} marcada pelo dia`).toBeChecked();
  }

  // E desmarca o dia inteiro de uma vez.
  await doDia.click();
  await expect(contagem).toHaveCount(0);
  for (let i = 1; i <= 3; i++) {
    await expect(caixas.nth(i)).not.toBeChecked();
  }
});
