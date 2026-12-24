import { expect, test, type Page } from "@playwright/test";

import { lerCreds, loginComoDono, type CredsE2E } from "./helpers/login-admin";
import { execNpx } from "./utils/npx";

test.setTimeout(240_000);
test.use({ locale: "pt-BR" });
test.describe.configure({ mode: "serial" });

let creds: CredsE2E = lerCreds();

/**
 * Fase 5c - controles canônicos: produtos, tipo de pessoa nos dialogs de
 * contato e papéis do agente montam `ui/tabs`; radar e histórico da agenda são
 * FILTRO, não aba (`role="group"` + botões com `aria-pressed`, decisão de axe
 * para não deixar `aria-controls` apontando para painel inexistente); a sub-nav
 * do detalhe de tenant é `<nav>` com links e `aria-current` (navegação é URL -
 * href, ctrl+click e botão voltar continuam - e o ativo sai do `pathname`).
 *
 * As precondições são semeadas AQUI, não pressupostas (mesmo molde de
 * `agente-papeis-operador`): `seed-e2e-capacidades` para o `mcp_agent` (a tela
 * de papéis é dele) e `seed-e2e-system-update` para o dono do servidor - o
 * `/admin/*` lê `platform_admins` e sem esta linha o login do dono cai em
 * `/admin/forbidden`.
 */
test.beforeAll(() => {
  execNpx(["tsx", "scripts/seed-e2e-capacidades.ts"], { stdio: "inherit" });
  execNpx(["tsx", "scripts/seed-e2e-system-update.ts"], { stdio: "inherit" });
  creds = lerCreds();
});

async function saudavel(page: Page) {
  await expect(page.getByText("Algo deu errado")).toHaveCount(0);
  await expect(page.getByText(/Erro ao (carregar|listar)/)).toHaveCount(0);
}

test("controles canônicos: abas em ui/tabs, filtros em group e sub-nav do tenant com href", async ({ page }) => {
  await loginComoDono(page, creds);

  // 1. produtos - abas do catalogo (a antiga "Configurações" virou
  // "Categorias e tabelas" na F1; a tablist externa continua "Abas do catálogo")
  await page.goto("/app/products");
  const catalogo = page.getByRole("tablist", { name: "Abas do catálogo" });
  await expect(catalogo).toBeVisible({ timeout: 15_000 });
  await expect(catalogo.getByRole("tab", { name: "Categorias e tabelas" })).toBeVisible();
  await expect(catalogo.getByRole("tab", { name: "Configurações" })).toHaveCount(0);
  await catalogo.getByRole("tab", { name: "Promoções" }).click();
  await expect(catalogo.getByRole("tab", { name: "Promoções" })).toHaveAttribute("data-state", "active");
  await saudavel(page);
  await page.screenshot({ path: "evidence/fase5-tabs-unicas/1-produtos-abas-desktop.png" });

  // 2. radar - categorias (subtela própria desde que a landing foi fatiada).
  // É filtro em grupo de botões: o recorte é o mesmo bloco, não há tabpanel.
  await page.goto("/app/radar/categorias");
  const categorias = page.getByRole("group", { name: "Categorias" });
  await expect(categorias).toBeVisible({ timeout: 15_000 });
  const oportunidade = categorias.getByRole("button", { name: /^Oportunidade/ });
  await oportunidade.click();
  await expect(oportunidade).toHaveAttribute("aria-pressed", "true");
  await saudavel(page);
  await page.screenshot({ path: "evidence/fase5-tabs-unicas/2-radar-categorias-desktop.png" });

  // 3. historico da agenda (vitrine - nao toca banco). Filtro em grupo de
  // botões com aria-pressed; o conteúdo é a mesma lista recortada.
  await page.goto("/vitrine-agenda");
  const hist = page.getByTestId("historico-da-agenda");
  await expect(hist).toBeVisible({ timeout: 15_000 });
  const cancelados = hist.getByTestId("aba-cancelados");
  await cancelados.click();
  await expect(hist).toHaveAttribute("data-aba", "cancelados");
  await expect(cancelados).toHaveAttribute("aria-pressed", "true");
  await saudavel(page);
  await page.screenshot({ path: "evidence/fase5-tabs-unicas/3-agenda-historico-desktop.png" });

  // 4. dialog de novo cliente - tipo de pessoa
  await page.goto("/app/contacts");
  await page.getByRole("button", { name: "Novo cliente" }).click();
  const tipo = page.getByRole("tablist", { name: "Tipo de pessoa" });
  await expect(tipo).toBeVisible({ timeout: 15_000 });
  await tipo.getByRole("tab", { name: "Pessoa física" }).click();
  await expect(tipo.getByRole("tab", { name: "Pessoa física" })).toHaveAttribute("data-state", "active");
  await page.screenshot({ path: "evidence/fase5-tabs-unicas/4-dialog-tipo-pessoa-desktop.png" });
  await page.keyboard.press("Escape");

  // 5. papel do agente
  await page.goto(`/app/ai/agents/${creds.capacidades!.agent_id}`);
  const papeis = page.getByRole("tablist", { name: "Papéis do agente" });
  await expect(papeis).toBeVisible({ timeout: 15_000 });
  await page.getByTestId("papel-operacao").click();
  await expect(page.getByTestId("papel-operacao")).toHaveAttribute("data-state", "active");
  await saudavel(page);
  await page.screenshot({ path: "evidence/fase5-tabs-unicas/5-agente-papeis-desktop.png" });

  // 6. sub-nav do detalhe de tenant: navegacao e' URL; o controle atual e' um
  // <nav> com links e aria-current, nao tablist (sem painel de abas).
  await page.goto("/admin/tenants");
  await page.locator('a[href^="/admin/tenants/"]:not([href="/admin/tenants/new"])').first().click();
  await expect(page).toHaveURL(/\/admin\/tenants\/[0-9a-f-]{36}/, { timeout: 15_000 });
  const subnav = page.getByRole("navigation", { name: "Seções do tenant" });
  await expect(subnav.getByRole("link", { name: "Visão Geral" })).toBeVisible();
  await expect(subnav.getByRole("link", { name: "Saúde" })).toHaveAttribute("href", /\/health$/);
  await expect(subnav.getByRole("link", { name: /em breve/ })).toHaveCount(2);
  await saudavel(page);
  await page.screenshot({ path: "evidence/fase5-tabs-unicas/6-admin-tenant-abas-desktop.png" });
});
