import { expect, type Page } from "@playwright/test";

import { lerCreds } from "./login-admin";
import { agoraNoServidor, generateTotp, msUntilNextTotpWindow } from "../utils/totp";

/**
 * PROVA DE MFA NO DIÁLOGO, COM TOTP REAL.
 *
 * O vínculo eleva a sessão para aal2 pelo server action `provarMfaNoTurno`
 * antes de emitir/aprovar — a tela exige o código mesmo com a sessão recém
 * aberta.
 *
 * O código TOTP é de uso ÚNICO e o login gastou o da janela corrente: pedir a
 * prova no mesmo intervalo devolve "inválido" para sempre. Por isso cada
 * tentativa ESPERA a próxima janela de 30 s antes de digitar, em vez de repetir
 * o mesmo código quatro vezes seguidas.
 */
export async function provarComTotp(page: Page, rotuloDoBotao: RegExp): Promise<void> {
  const segredo = lerCreds().admin_totp?.secret;
  expect(segredo, "admin_totp ausente em .e2e-creds.json").toBeTruthy();

  const dialogo = page.getByRole("dialog");
  await expect(dialogo).toBeVisible({ timeout: 15_000 });

  let ultimoErro = "(sem erro visível)";
  for (let tentativa = 0; tentativa < 3; tentativa++) {
    // Janela nova: o código do login não pode ser reapresentado.
    await page.waitForTimeout(msUntilNextTotpWindow(agoraNoServidor()) + 600);

    const codigo = generateTotp(segredo!, agoraNoServidor());
    const campos = dialogo
      .getByRole("group", { name: /código de 6 dígitos/i })
      .locator("input");
    for (let i = 0; i < 6; i++) {
      await campos.nth(i).fill(codigo[i]!);
    }
    await dialogo.getByRole("button", { name: rotuloDoBotao }).click();

    const fechou = await dialogo
      .waitFor({ state: "hidden", timeout: 20_000 })
      .then(() => true)
      .catch(() => false);
    if (fechou) return;

    ultimoErro = (await dialogo.getByRole("alert").textContent().catch(() => null)) ?? ultimoErro;
  }

  throw new Error(`a prova de TOTP não passou em 3 janelas — último erro na tela: ${ultimoErro}`);
}
