import { expect, test } from "@playwright/test";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";
import { provarComTotp } from "./helpers/prova-de-mfa";
import {
  limparVinculos,
  semearVinculo,
  telefoneDeTeste,
  ultimos4,
} from "./helpers/vinculo-telefone";

/**
 * JORNADA DO VÍNCULO DE TELEFONE — contra a API REAL, sem `page.route`.
 *
 * O ato 1 (código) e o ato 3 (aprovar/revogar) existem em
 * `app/api/v1/me/phone-links` desde o #1216 e estão em produção. O ato 2 — a
 * mensagem no WhatsApp que cria o `pending` — não é simulável sem WAHA, então
 * a linha é semeada no banco no mesmo formato que o ingest grava, e TODO o
 * resto é produto: GET, TOTP na sessão, POST approve/reject/revoke.
 *
 * Também se prova o gate: o cartão é do admin. O POST exige admin, e mostrar a
 * superfície a um manager seria um beco com 403 no fim.
 */

test.use({ viewport: { width: 1440, height: 900 } });
test.setTimeout(300_000);

const CARD = "cartao-vinculo-telefone";

test("admin aprova, revoga e emite o código do próprio telefone", async ({ page }) => {
  await loginComoAdmin(page, lerCreds());
  await page.goto("/app/settings/security");

  const card = page.getByTestId(CARD);
  await expect(card, "o cartão aparece para admin").toBeVisible({ timeout: 30_000 });

  // Estado inicial limpo e um pedido pendente, como o ato 2 deixaria.
  await limparVinculos();
  const telefone = telefoneDeTeste();
  await semearVinculo("pending", telefone);
  await page.reload();

  await expect(card.getByText("Pedido de vínculo aguardando você")).toBeVisible({
    timeout: 30_000,
  });
  await expect(card.getByText("Pendente")).toBeVisible();
  await expect(card.getByText(new RegExp(`\\*+${ultimos4(telefone)}$`))).toBeVisible();

  // Aprovar: diálogo mostra o número INTEIRO, exige TOTP e chama o POST real.
  await card.getByRole("button", { name: "Revisar e aprovar" }).click();
  await expect(page.getByRole("dialog")).toContainText(ultimos4(telefone));
  await provarComTotp(page, /^Aprovar este número$/);

  await expect(page.getByText("Telefone vinculado.", { exact: true })).toBeVisible({
    timeout: 20_000,
  });
  await expect(card.getByText("Número vinculado")).toBeVisible();
  await expect(card.getByText("Ativo")).toBeVisible();

  // Persistiu de verdade: o GET devolve o vínculo ativo no reload.
  await page.reload();
  await expect(card.getByText("Número vinculado")).toBeVisible({ timeout: 30_000 });
  await expect(card.getByText("Ativo")).toBeVisible();
  await expect(card.getByText(new RegExp(`\\*+${ultimos4(telefone)}$`))).toBeVisible();

  // Revogar: confirmação e POST real; a tela volta ao vazio.
  await card.getByRole("button", { name: "Revogar vínculo" }).click();
  await page.getByRole("button", { name: /^Revogar$/ }).click();
  await expect(page.getByText("Vínculo revogado.", { exact: true })).toBeVisible({
    timeout: 20_000,
  });
  await expect(card.getByText(/Nenhum telefone vinculado/)).toBeVisible();

  // Ato 1 com a rota real: código de 6 dígitos mostrado UMA vez, sem MFA no corpo.
  await card.getByRole("button", { name: /Gerar código de vínculo/ }).click();
  await provarComTotp(page, /^Gerar código$/);
  await expect(page.getByText("Envie este código pelo WhatsApp da empresa")).toBeVisible({
    timeout: 20_000,
  });
  await expect(card.getByText(/vincular \d{6}/)).toBeVisible();
  await expect(card.getByText("Se você gerar outro código, este deixa de valer.")).toBeVisible();
});

test("o cartão do vínculo não aparece para quem não é admin", async ({ page }) => {
  const creds = lerCreds();
  await page.goto("/login");
  await page.locator("#email").fill(creds.users.manager!.email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: /entrar/i }).click();
  await page.waitForURL(/\/app\//, { timeout: 30_000 });

  await page.goto("/app/settings/security");
  await expect(page.getByRole("heading", { name: "Segurança" })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByTestId(CARD), "manager não vê o cartão").toHaveCount(0);
});
