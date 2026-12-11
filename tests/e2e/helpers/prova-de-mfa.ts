import { expect, type Page } from "@playwright/test";

import { lerCreds } from "./login-admin";
import { agoraNoServidor, generateTotp, msUntilNextTotpWindow } from "../utils/totp";

/**
 * PROVA DE MFA NO DIÁLOGO, COM TOTP REAL.
 *
 * O vínculo eleva a sessão para aal2 pelo server action `provarMfaNoTurno`
 * antes de emitir/aprovar — a tela exige o código mesmo com a sessão recém
 * aberta. O código é de uso ÚNICO e o login já gastou um na mesma janela de
 * 30 s; por isso a tentativa espera a próxima janela em vez de reprovar o teste
 * por relógio.
 *
 * Devolve `true` quando o diálogo fechou (a prova passou e a ação seguiu).
 */
export async function provarComTotp(page: Page, rotuloDoBotao: RegExp): Promise<void> {
  const segredo = lerCreds().admin_totp?.secret;
  expect(segredo, "admin_totp ausente em .e2e-creds.json").toBeTruthy();

  const dialogo = page.getByRole("dialog");
  await expect(dialogo).toBeVisible({ timeout: 15_000 });

  for (let tentativa = 0; tentativa < 4; tentativa++) {
    if (msUntilNextTotpWindow(agoraNoServidor()) < 4_000) {
      await page.waitForTimeout(msUntilNextTotpWindow(agoraNoServidor()) + 500);
    }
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
  }

  throw new Error("a prova de TOTP não passou em 4 janelas");
}
