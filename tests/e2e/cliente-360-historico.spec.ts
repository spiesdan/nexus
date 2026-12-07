import { expect, test, type Page } from "@playwright/test";

import { lerCreds } from "./helpers/login-admin";
import { rotuloDoPedido, semearPedido, semearProduto } from "./helpers/pedidos";

test.setTimeout(300_000);

async function entrar(page: Page): Promise<void> {
  const creds = lerCreds();
  await page.goto("/login");
  await page.locator("#email").fill(creds.users.manager!.email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: /entrar/i }).click();
  await page.waitForURL(/\/app\//, { timeout: 60_000 });
}

/**
 * VISÃO GERAL DE CLIENTE — PR B: recorrentes + histórico paginado.
 *
 * 7 compras válidas + 1 rascunho excluído; o mesmo produto em 2 pedidos vira
 * recorrente. A tabela mostra 5 na página 1 e 2 na página 2; o rascunho não
 * aparece; a paginação muda a URL e o server renderiza a página certa.
 */
test("cliente 360: recorrentes e histórico de 5 por página", async ({ page }) => {
  const carimbo = Date.now();
  const sufixo = String(carimbo).slice(-6);
  await entrar(page);
  const produtoId = await semearProduto(page, `Produto B ${sufixo}`);

  const contatoResp = await page.request.post("/api/v1/contacts", {
    data: { display_name: `Cliente B ${sufixo}`, source: "manual", cidade: "Mafra", uf: "SC" },
  });
  expect(contatoResp.status(), "não deu para semear o contato").toBe(201);
  const contatoId = ((await contatoResp.json()) as { data: { contact: { id: string } } }).data
    .contact.id;

  const numeros: number[] = [];
  for (let i = 0; i < 7; i += 1) {
    const pedido = await semearPedido(page, `Cliente B ${sufixo} ${i}`, {
      produtoId,
      contactId: contatoId,
      precoCents: 10000 + i,
    });
    numeros.push(pedido.numero);
  }
  const rascunho = await semearPedido(page, `Rascunho B ${sufixo}`, {
    produtoId,
    contactId: contatoId,
    status: "rascunho",
    precoCents: 99999,
  });

  await page.goto(`/app/contacts/${contatoId}`);
  const recorrentes = page.getByTestId("visao-recorrentes");
  const historico = page.getByTestId("visao-historico");
  await expect(recorrentes).toBeVisible({ timeout: 30_000 });
  await expect(recorrentes).toContainText(`Produto B ${sufixo}`);
  await expect(historico).toBeVisible();

  const linhas = historico.locator("tbody tr");
  await expect(linhas).toHaveCount(5);
  await expect(historico).toContainText("Página 1 de 2");
  await expect(historico).toContainText(rotuloDoPedido(numeros[6]!));
  await expect(historico).not.toContainText(rotuloDoPedido(rascunho.numero));

  await historico.getByRole("link", { name: "Próxima" }).click();
  await page.waitForURL(/compras=2/);
  await expect(page.getByTestId("visao-historico").locator("tbody tr")).toHaveCount(2);
  await expect(page.getByTestId("visao-historico")).toContainText("Página 2 de 2");

  await page.setViewportSize({ width: 390, height: 844 });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, "a aba não pode ter scroll horizontal em 390").toBeLessThanOrEqual(1);
});
