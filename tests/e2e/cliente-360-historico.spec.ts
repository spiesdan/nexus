import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "@playwright/test";

import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

import { lerCreds } from "./helpers/login-admin";
import { rotuloDoPedido, semearPedido, semearProduto } from "./helpers/pedidos";

test.setTimeout(300_000);

const env = carregarEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

async function entrar(page: Page): Promise<void> {
  const creds = lerCreds();
  await page.goto("/login");
  await page.locator("#email").fill(creds.users.manager!.email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: /entrar/i }).click();
  await page.waitForURL(/\/app\//, { timeout: 60_000 });
}

async function criarContato(page: Page, nome: string): Promise<string> {
  const resp = await page.request.post("/api/v1/contacts", {
    data: { display_name: nome, source: "manual", cidade: "Mafra", uf: "SC" },
  });
  expect(resp.status(), "não deu para semear o contato").toBe(201);
  return ((await resp.json()) as { data: { contact: { id: string } } }).data.contact.id;
}

/**
 * VISÃO GERAL DE CLIENTE — PR B: recorrentes + histórico paginado.
 *
 * Recorrência é DIA distinto: o produto do contato 1 tem 4 pedidos no dia A e
 * 3 no dia B (recorrente, "a cada 19 dias"); o produto do contato 2 tem 7
 * pedidos no MESMO dia e NÃO pode aparecer em recorrentes. O histórico mostra
 * 5 na página 1 e 2 na página 2; `?compras=99` cai na última válida (2) e
 * `?compras=0` na 1, nunca vazio com "Página 3 de 2".
 */
test("cliente 360: recorrência por dia e histórico de 5 por página", async ({ page }) => {
  const carimbo = Date.now();
  const sufixo = String(carimbo).slice(-6);
  await entrar(page);
  const produtoId = await semearProduto(page, `Produto B ${sufixo}`);
  const contatoId = await criarContato(page, `Cliente B ${sufixo}`);

  const pedidos: { id: string; numero: number }[] = [];
  for (let i = 0; i < 7; i += 1) {
    pedidos.push(
      await semearPedido(page, `Cliente B ${sufixo} ${i}`, {
        produtoId,
        contactId: contatoId,
        precoCents: 10000 + i,
      }),
    );
  }
  // 4 no dia A, 3 no dia B → 2 dias distintos, mediana 19 dias.
  const diaA = pedidos.slice(0, 4).map((p) => p.id);
  const diaB = pedidos.slice(4).map((p) => p.id);
  await admin
    .from("commercial_orders")
    .update({ created_at: "2026-11-01T10:00:00Z" })
    .in("id", diaA);
  await admin
    .from("commercial_orders")
    .update({ created_at: "2026-11-20T10:00:00Z" })
    .in("id", diaB);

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
  await expect(recorrentes).toContainText("a cada 19 dias");
  await expect(historico).toBeVisible();

  const linhas = historico.locator("tbody tr");
  await expect(linhas).toHaveCount(5);
  await expect(historico).toContainText("Página 1 de 2");
  await expect(historico).not.toContainText(rotuloDoPedido(rascunho.numero));

  // A página aberta é anunciada como atual; a outra não. Sem isso, leitor de
  // tela ouve dois links iguais e não sabe onde está.
  const paginacao = page.getByRole("navigation", { name: "Paginação do histórico" });
  await expect(paginacao.getByRole("link", { name: "Página 1", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(
    paginacao.getByRole("link", { name: "Página 2", exact: true }),
  ).not.toHaveAttribute("aria-current", "page");

  await historico.getByRole("link", { name: "Próxima" }).click();
  await page.waitForURL(/compras=2/);
  await expect(page.getByTestId("visao-historico").locator("tbody tr")).toHaveCount(2);
  await expect(page.getByTestId("visao-historico")).toContainText("Página 2 de 2");
  await expect(paginacao.getByRole("link", { name: "Página 2", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );

  // Página fora do intervalo: cai na última válida, não no vazio.
  await page.goto(`/app/contacts/${contatoId}?compras=99`);
  await expect(page).toHaveURL(/compras=2/);
  await expect(page.getByTestId("visao-historico").locator("tbody tr")).toHaveCount(2);

  // Página 0: cai na 1.
  await page.goto(`/app/contacts/${contatoId}?compras=0`);
  await expect(page.getByTestId("visao-historico").locator("tbody tr")).toHaveCount(5);
  await expect(page.getByTestId("visao-historico")).toContainText("Página 1 de 2");

  // "Ver produtos" troca a aba pelo estado controlado (o clique via DOM num
  // TabsTrigger Radix ficava inerte no Chromium real). Clique e teclado.
  const verProdutos = page.getByRole("button", { name: "Ver produtos" });
  await verProdutos.click();
  await expect(page.getByRole("tab", { name: "Produtos", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByRole("tabpanel")).toBeVisible();

  await page.getByRole("tab", { name: "Visão geral", exact: true }).click();
  await verProdutos.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("tab", { name: "Produtos", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );

  // Mesmo comportamento em 390.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("tab", { name: "Visão geral", exact: true }).click();
  await page.getByRole("button", { name: "Ver produtos" }).click();
  await expect(page.getByRole("tab", { name: "Produtos", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByRole("tabpanel")).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });

  // 7 pedidos no MESMO dia não são recorrência — em outro contato, para não
  // mexer na paginação acima.
  const contatoMesmoDia = await criarContato(page, `Cliente Mesmo Dia ${sufixo}`);
  const produtoMesmoDia = await semearProduto(page, `Produto Mesmo Dia ${sufixo}`);
  for (let i = 0; i < 7; i += 1) {
    await semearPedido(page, `Cliente Mesmo Dia ${sufixo} ${i}`, {
      produtoId: produtoMesmoDia,
      contactId: contatoMesmoDia,
      precoCents: 10000 + i,
    });
  }
  await page.goto(`/app/contacts/${contatoMesmoDia}`);
  await expect(page.getByTestId("visao-recorrentes")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("visao-recorrentes")).not.toContainText(
    `Produto Mesmo Dia ${sufixo}`,
  );

  await page.setViewportSize({ width: 390, height: 844 });
  const historicoNoCelular = page.getByTestId("visao-historico");
  await expect(historicoNoCelular.getByTestId("historico-mobile")).toBeVisible();
  await expect(historicoNoCelular.locator("table")).toBeHidden();
  await expect(historicoNoCelular.getByTestId("historico-mobile").locator("li")).toHaveCount(5);
  await expect(historicoNoCelular).toContainText("1–5 de 7");
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, "a aba não pode ter scroll horizontal em 390").toBeLessThanOrEqual(1);
});
