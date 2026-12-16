/**
 * FILTRO DE CIDADE NA TELA DE CLIENTES — volta do cliente, reload e remoção.
 *
 * Defeito do dono: filtrar por cidade, abrir um cliente e clicar em Voltar
 * perdia o filtro. A prova cobre o caminho real com banco local:
 *  - filtrar por cidade deixa a lista filtrada e o rótulo canônico na URL
 *    (acento em UTF-8: `?cidade=Ribeir%C3%A3o+Preto%2FSP`);
 *  - abrir o cliente mostra o Voltar no detalhe; clicar nele devolve à lista
 *    filtrada, com o seletor e o chip preservados;
 *  - voltar pelo navegador, recarregar a lista e remover o filtro funcionam;
 *  - sair de Clientes e entrar de novo pelo menu começa sem filtro;
 *  - capturas reais em 1440 e 390, sem rolagem horizontal.
 */
import { mkdirSync } from "node:fs";
import path from "node:path";

import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "@playwright/test";

import { lerCreds } from "./helpers/login-admin";

const PASTA = path.join(process.cwd(), "evidence", "2026-12-15-filtro-cidade-clientes");
const creds = lerCreds();
const ORG = (creds as unknown as { org_id: string }).org_id;
const svc = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { persistSession: false } },
);

const CARIMBO = `${Date.now()}`;
const CIDADE = "Ribeirão Preto";
const UF = "SP";
const ROTULO = `${CIDADE}/${UF}`;
const NOME_ALVO = `0 E2E Filtro Cidade ${CARIMBO} Alvo`;
const NOME_OUTRO = `0 E2E Filtro Cidade ${CARIMBO} Outra Cidade`;

test.beforeAll(async () => {
  await svc
    .from("contacts")
    .delete()
    .eq("organization_id", ORG)
    .like("display_name", "0 E2E Filtro Cidade %");
  const agora = new Date().toISOString();
  const { error } = await svc.from("contacts").insert([
    {
      organization_id: ORG,
      display_name: NOME_ALVO,
      name: NOME_ALVO,
      cidade: CIDADE,
      uf: UF,
      source: "manual",
      source_metadata: {},
      last_activity_at: agora,
    },
    {
      organization_id: ORG,
      display_name: NOME_OUTRO,
      name: NOME_OUTRO,
      cidade: "Mafra",
      uf: "SC",
      source: "manual",
      source_metadata: {},
      last_activity_at: agora,
    },
  ]);
  expect(error, "semear contatos do filtro de cidade").toBeNull();
});

test.afterAll(async () => {
  await svc
    .from("contacts")
    .delete()
    .eq("organization_id", ORG)
    .like("display_name", "0 E2E Filtro Cidade %");
});

async function entrar(page: Page): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(creds.users.manager!.email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: /entrar/i }).click();
  await page.waitForURL(/\/app\//, { timeout: 60_000 });
}

async function semRolagemHorizontal(page: Page, momento: string): Promise<void> {
  const medidas = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(
    medidas.scrollWidth,
    `rolagem horizontal em ${momento}: ${medidas.scrollWidth}px > ${medidas.clientWidth}px`,
  ).toBeLessThanOrEqual(medidas.clientWidth + 1);
}

async function capturar(page: Page, arquivo: string, fullPage = false): Promise<void> {
  mkdirSync(PASTA, { recursive: true });
  await page.screenshot({ path: path.join(PASTA, arquivo), fullPage });
}

/** O shell rola dentro de `#conteudo`; no celular a tabela fica abaixo do filtro. */
async function rolarListaAteAsLinhas(page: Page, topo: number): Promise<void> {
  await page.locator("#conteudo").evaluate((el, y) => {
    el.scrollTop = y;
  }, topo);
}

async function conferirListaFiltrada(page: Page): Promise<void> {
  const seletor = page.locator("#filtro-cidade");
  await expect(seletor).toHaveValue(ROTULO, { timeout: 20_000 });
  await expect(page.getByText(`Cidade: ${ROTULO}`, { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: NOME_ALVO, exact: true })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByText(NOME_OUTRO, { exact: true })).toHaveCount(0);
  const url = new URL(page.url());
  expect(url.pathname).toBe("/app/contacts");
  expect(url.searchParams.get("cidade")).toBe(ROTULO);
  expect(url.search).toContain("cidade=Ribeir%C3%A3o+Preto%2FSP");
}

test("filtro de cidade permanece ao voltar do cliente e é limpo ao remover ou sair", async ({
  page,
}) => {
  test.setTimeout(420_000);
  await entrar(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/app/contacts");
  await expect(page.getByRole("heading", { level: 1, name: "Clientes" })).toBeVisible({
    timeout: 30_000,
  });

  const seletor = page.locator("#filtro-cidade");
  await expect(seletor.locator("option", { hasText: ROTULO })).toHaveCount(1, {
    timeout: 30_000,
  });
  await seletor.selectOption(ROTULO);
  await conferirListaFiltrada(page);
  await semRolagemHorizontal(page, "lista filtrada em 1440");
  await capturar(page, "lista-filtrada-1440.png", true);

  // Abrir o cliente e voltar pelo botão da tela: o filtro e a lista continuam.
  await page.getByRole("link", { name: NOME_ALVO, exact: true }).click();
  await expect(page).toHaveURL(/\/app\/contacts\/[^?]+\?voltar=/, { timeout: 150_000 });
  await expect(page.getByRole("heading", { level: 1, name: NOME_ALVO })).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.getByRole("link", { name: "Voltar", exact: true })).toBeVisible();
  const linkVoltar = page.getByTestId("voltar-clientes");
  await expect(linkVoltar).toHaveAttribute("href", /\/app\/contacts\?cidade=/);
  await capturar(page, "detalhe-voltar-1440.png");

  await page.getByRole("link", { name: "Voltar", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/contacts\?cidade=/, { timeout: 30_000 });
  await conferirListaFiltrada(page);
  await capturar(page, "lista-apos-voltar-1440.png", true);

  // Voltar pelo navegador devolve a mesma lista filtrada.
  await page.getByRole("link", { name: NOME_ALVO, exact: true }).click();
  await expect(page).toHaveURL(/\/app\/contacts\/[^?]+\?voltar=/, { timeout: 90_000 });
  await page.goBack();
  await expect(page).toHaveURL(/\/app\/contacts\?cidade=/, { timeout: 30_000 });
  await conferirListaFiltrada(page);

  // Reload na lista com a query preserva o filtro.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Clientes" })).toBeVisible({
    timeout: 30_000,
  });
  await conferirListaFiltrada(page);

  // 390: mesma prova visual e de comportamento.
  await page.setViewportSize({ width: 390, height: 844 });
  await conferirListaFiltrada(page);
  await semRolagemHorizontal(page, "lista filtrada em 390");
  await rolarListaAteAsLinhas(page, 300);
  await capturar(page, "lista-filtrada-390.png");

  await page.getByRole("link", { name: NOME_ALVO, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: NOME_ALVO })).toBeVisible({
    timeout: 90_000,
  });
  await expect(page.getByRole("link", { name: "Voltar", exact: true })).toBeVisible();
  await semRolagemHorizontal(page, "detalhe do cliente em 390");
  await capturar(page, "detalhe-voltar-390.png");

  await page.getByRole("link", { name: "Voltar", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/contacts\?cidade=/, { timeout: 30_000 });
  await conferirListaFiltrada(page);
  await semRolagemHorizontal(page, "lista após voltar em 390");
  await rolarListaAteAsLinhas(page, 300);
  await capturar(page, "lista-apos-voltar-390.png");

  // Remover o filtro (chip) limpa a URL e volta à lista completa.
  await page.locator(`button[title="Cidade: ${ROTULO}"]`).click();
  await expect(page).toHaveURL(/\/app\/contacts$/, { timeout: 20_000 });
  await expect(seletor).toHaveValue("");
  await expect(page.getByText(`Cidade: ${ROTULO}`, { exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: NOME_ALVO, exact: true })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByRole("link", { name: NOME_OUTRO, exact: true })).toBeVisible({
    timeout: 20_000,
  });
  await rolarListaAteAsLinhas(page, 300);
  await capturar(page, "lista-sem-filtro-390.png");

  // Sair de Clientes e entrar de novo pelo menu começa sem filtro.
  await page.setViewportSize({ width: 1440, height: 1000 });
  await seletor.selectOption(ROTULO);
  await conferirListaFiltrada(page);
  await page.goto("/app/pedidos");
  await expect(page).toHaveURL(/\/app\/pedidos/, { timeout: 30_000 });
  await page.getByRole("link", { name: "Clientes", exact: true }).first().click();
  await expect(page).toHaveURL(/\/app\/contacts$/, { timeout: 30_000 });
  const seletorLimpo = page.locator("#filtro-cidade");
  await expect(seletorLimpo).toHaveValue("");
  await expect(page.getByText(`Cidade: ${ROTULO}`, { exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: NOME_ALVO, exact: true })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByRole("link", { name: NOME_OUTRO, exact: true })).toBeVisible({
    timeout: 20_000,
  });
  await semRolagemHorizontal(page, "lista sem filtro em 1440");
  await capturar(page, "lista-sem-filtro-1440.png", true);
});
