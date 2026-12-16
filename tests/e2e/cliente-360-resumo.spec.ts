import { expect, test, type Page } from "@playwright/test";

import { lerCreds } from "./helpers/login-admin";
import { rotuloDoPedido, semearPedido, semearProdutoComoServico } from "./helpers/pedidos";

test.setTimeout(300_000);

/**
 * VISÃO GERAL DO CLIENTE — resumo comercial do PR A.
 *
 * Um cliente com 2 pedidos válidos e um título parcial: total comprado,
 * total pago e saldo precisam bater com o banco; a última compra mostra itens;
 * as definições ficam visíveis. Capturas 1440/390.
 */
async function entrar(page: Page): Promise<void> {
  const creds = lerCreds();
  await page.goto("/login");
  await page.locator("#email").fill(creds.users.manager!.email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: /entrar/i }).click();
  await page.waitForURL(/\/app\//, { timeout: 60_000 });
}

test("cliente 360: resumo comercial bate com o banco e mostra a última compra", async ({
  page,
}) => {
  const carimbo = Date.now();
  const sufixo = String(carimbo).slice(-6);
  await entrar(page);
  const produtoId = await semearProdutoComoServico(`Produto 360 ${sufixo}`);

  const contatoResp = await page.request.post("/api/v1/contacts", {
    data: {
      display_name: `Cliente 360 ${sufixo}`,
      source: "manual",
      cidade: "Mafra",
      uf: "SC",
    },
  });
  expect(contatoResp.status(), "não deu para semear o contato").toBe(201);
  const contatoId = ((await contatoResp.json()) as { data: { contact: { id: string } } }).data
    .contact.id;

  const primeiro = await semearPedido(page, `Cliente 360 ${sufixo}`, {
    produtoId,
    contactId: contatoId,
    precoCents: 10000,
  });
  const segundo = await semearPedido(page, `Cliente 360 ${sufixo}`, {
    produtoId,
    contactId: contatoId,
    precoCents: 20000,
  });

  const vencimento = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
  const tituloResp = await page.request.post("/api/v1/financeiro/recebiveis", {
    data: {
      contact_id: contatoId,
      order_id: primeiro.id,
      valor_original_cents: 10000,
      vencimento,
      parcelas: 1,
    },
  });
  expect(tituloResp.status(), "não deu para semear o título").toBe(201);
  const tituloId = ((await tituloResp.json()) as { data: { ids: string[] } }).data.ids[0]!;
  const pagamento = await page.request.post(
    `/api/v1/financeiro/recebiveis/${tituloId}/pagamentos`,
    { data: { valor_cents: 4000, pago_em: new Date().toISOString() } },
  );
  expect(pagamento.status(), "não deu para pagar o título").toBe(201);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/app/contacts/${contatoId}`);
  const total = page.getByTestId("visao-total-comprado");
  await expect(total).toBeVisible({ timeout: 30_000 });
  await expect(total).toContainText("R$ 300,00");
  await expect(page.getByTestId("visao-total-pago")).toContainText("R$ 40,00");
  await expect(page.getByTestId("visao-saldo")).toContainText("R$ 60,00");
  await expect(page.getByTestId("visao-pedidos")).toHaveText("2");
  await expect(page.getByTestId("visao-ultima-compra")).toContainText(
    rotuloDoPedido(segundo.numero),
  );
  await expect(page.getByText("Como calculamos")).toBeVisible();
  await page.screenshot({
    path: test.info().outputPath("cliente-360-1440.png"),
    fullPage: false,
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(total).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, "a aba não pode ter scroll horizontal em 390").toBeLessThanOrEqual(1);
  await page.screenshot({
    path: test.info().outputPath("cliente-360-390.png"),
    fullPage: false,
  });
});

test("cliente 360: sem compra e só rascunho mostram o atalho para Pedidos", async ({ page }) => {
  const carimbo = Date.now();
  const sufixo = String(carimbo).slice(-6);
  await entrar(page);
  const produtoId = await semearProdutoComoServico(`Produto Vazio ${sufixo}`);

  // 1) Contato sem nenhum pedido.
  const semPedidoResp = await page.request.post("/api/v1/contacts", {
    data: { display_name: `Cliente Vazio ${sufixo}`, source: "manual", cidade: "Mafra", uf: "SC" },
  });
  expect(semPedidoResp.status(), "não deu para semear o contato vazio").toBe(201);
  const semPedidoId = ((await semPedidoResp.json()) as { data: { contact: { id: string } } })
    .data.contact.id;

  await page.goto(`/app/contacts/${semPedidoId}`);
  const vazio = page.getByTestId("vazio-visao-comercial");
  await expect(vazio).toBeVisible({ timeout: 30_000 });
  await expect(vazio).toContainText("Ainda sem compras registradas.");
  const atalho = vazio.getByRole("button", { name: "Ver todos os pedidos" });
  await expect(atalho).toBeVisible();
  await atalho.click();
  await expect(page.getByRole("tab", { name: "Pedidos" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByRole("tabpanel")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/app/contacts/${semPedidoId}`));

  // 2) Contato só com rascunho: é vazio de compra válida, mas o atalho existe.
  const rascunhoResp = await page.request.post("/api/v1/contacts", {
    data: { display_name: `Cliente Rascunho ${sufixo}`, source: "manual", cidade: "Mafra", uf: "SC" },
  });
  expect(rascunhoResp.status(), "não deu para semear o contato com rascunho").toBe(201);
  const rascunhoId = ((await rascunhoResp.json()) as { data: { contact: { id: string } } }).data
    .contact.id;
  await semearPedido(page, `Rascunho ${sufixo}`, {
    produtoId,
    contactId: rascunhoId,
    status: "rascunho",
    precoCents: 99999,
  });

  await page.goto(`/app/contacts/${rascunhoId}`);
  const vazioRascunho = page.getByTestId("vazio-visao-comercial");
  await expect(vazioRascunho).toBeVisible({ timeout: 30_000 });
  await expect(vazioRascunho).toContainText("Rascunhos e cancelados não contam como compra");
  await expect(vazioRascunho.getByRole("button", { name: "Ver todos os pedidos" })).toBeVisible();
});

test("cliente 360: atalhos do bloco sem título trocam de aba de verdade", async ({ page }) => {
  const carimbo = Date.now();
  const sufixo = String(carimbo).slice(-6);
  await entrar(page);
  const produtoId = await semearProdutoComoServico(`Produto Atalho ${sufixo}`);
  const contatoResp = await page.request.post("/api/v1/contacts", {
    data: { display_name: `Cliente Atalho ${sufixo}`, source: "manual", cidade: "Mafra", uf: "SC" },
  });
  expect(contatoResp.status(), "não deu para semear o contato").toBe(201);
  const contatoId = ((await contatoResp.json()) as { data: { contact: { id: string } } }).data
    .contact.id;
  await semearPedido(page, `Cliente Atalho ${sufixo}`, {
    produtoId,
    contactId: contatoId,
    precoCents: 15000,
  });

  await page.goto(`/app/contacts/${contatoId}`);
  await expect(page.getByTestId("aviso-sem-titulo")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("visao-total-pago")).toContainText("Não controlado aqui");

  await page.getByRole("button", { name: "Ver pedidos do cliente" }).click();
  await expect(page.getByRole("tab", { name: "Pedidos" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel")).toBeVisible();

  await page.getByRole("tab", { name: "Visão geral" }).click();
  await page.getByRole("button", { name: "Abrir financeiro" }).click();
  await expect(page.getByRole("tab", { name: "Financeiro" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByRole("tabpanel")).toBeVisible();
});
