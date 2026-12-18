import * as fs from "node:fs";
import * as path from "node:path";
import { expect, test, type Page } from "@playwright/test";

import { execNpx } from "./utils/npx";

/**
 * Jornada da Recompra (Radar sobre pedidos reais).
 *
 * Seed com 5 vendas espaçadas ~22 dias e última há 30 → "Recompra atrasada".
 * Sem tocar em lead, conversa ou follow-up: a fonte é commercial_orders.
 */
const RAIZ = path.join(__dirname, "..", "..");

interface Creds {
  password: string;
  users: Record<string, { email: string } | undefined>;
}

function lerCreds(): Creds {
  const p = path.join(RAIZ, ".e2e-creds.json");
  if (!fs.existsSync(p)) throw new Error("`.e2e-creds.json` ausente — rode `scripts/seed-e2e-credentials.ts`");
  return JSON.parse(fs.readFileSync(p, "utf8")) as Creds;
}

async function entrar(page: Page, creds: Creds) {
  const usuario = creds.users.manager;
  if (!usuario) throw new Error(".e2e-creds.json sem o usuário `manager`");
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(usuario.email);
  await page.getByLabel(/senha/i).fill(creds.password);
  await page.getByRole("button", { name: /entrar/i }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });
}

test.beforeAll(() => {
  execNpx(["tsx", "scripts/seed-e2e-recompra.ts"], { stdio: "inherit", cwd: RAIZ });
});

test("recompra atrasada aparece com atraso e link para os pedidos", async ({ page }) => {
  const creds = lerCreds();
  await entrar(page, creds);
  // A lista clássica de recompra é uma TELA do Radar desde que a landing foi
  // fatiada (a antiga seção rolada vivia em /app/radar).
  await page.goto("/app/radar/oportunidades");

  await expect(page.getByRole("heading", { name: "Todos os alertas de recompra" })).toBeVisible({
    timeout: 20_000,
  });
  // O banco é compartilhado entre specs: outro contato (ex.: "Cliente B ..."
  // semeado por cliente-360-historico) pode aparecer antes na ordenação por
  // atraso. O clique tem de sair do card do Mercado, nunca do primeiro
  // "Ver pedidos" da página inteira.
  const cartaoMercado = page
    .locator("div")
    .filter({ has: page.getByRole("link", { name: "Mercado E2E Recompra", exact: true }) })
    .filter({ has: page.getByRole("link", { name: /ver pedidos/i }) })
    .last();
  await expect(cartaoMercado).toBeVisible({ timeout: 20_000 });
  // O selo "Recompra atrasada" fica dentro do card (o <option> escondido do
  // filtro tem o mesmo texto e não entra aqui). O que importa é o selo
  // APARECER no card do Mercado.
  await expect(cartaoMercado.getByText(/recompra atrasada/i)).toBeVisible({ timeout: 20_000 });
  // O número de dias depende do relógio (a fixture é "última compra há 30d"),
  // então o selo é medido pela FORMA "+Nd", não por um 8 fixo que envelhece.
  await expect(cartaoMercado.getByText(/\+\d+d?/i)).toBeVisible({ timeout: 20_000 });

  const verPedidos = cartaoMercado.getByRole("link", { name: /ver pedidos/i });
  await expect(verPedidos).toBeVisible({ timeout: 20_000 });
  await verPedidos.click();
  await page.waitForURL(/\/app\/contacts\//, { timeout: 20_000 });
  await expect(page.getByText("Mercado E2E Recompra", { exact: false }).first()).toBeVisible({ timeout: 20_000 });
});
