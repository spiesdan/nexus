import { mkdirSync } from "node:fs";
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";
import { provarComTotp } from "./helpers/prova-de-mfa";
import { limparVinculos, semearVinculo, telefoneDeTeste } from "./helpers/vinculo-telefone";

/**
 * CAPTURAS DO VÍNCULO DE TELEFONE — os estados da tela em 1440 e 390.
 *
 * A tela fala com a API REAL (`/api/v1/me/phone-links`, do #1216, em produção).
 * Os estados vêm de dados semeados no banco no formato do ato 2, não de
 * `page.route` com corpo inventado. A única borda de rede forçada é o GET
 * ABORTADO no fio, que é o caminho real de falha de leitura.
 *
 * O estado "carregando" não é capturado aqui: prender a rota para fotografar o
 * spinner deixava o handler pendente e a spec caía em "Route is already
 * handled". Ele está coberto pelo teste de componente, com tempo determinístico.
 *
 * A aprovação usa a API real (TOTP na sessão + POST /approve), então o
 * "ativo" desta captura é o mesmo que a pessoa vê depois de aprovar.
 */

const PASTA = path.join(process.cwd(), "evidence", "2026-12-11-vinculo-telefone");
const CARD = "cartao-vinculo-telefone";

async function capturar(page: Page, nome: string) {
  await page.getByTestId(CARD).scrollIntoViewIfNeeded();
  await page.getByTestId(CARD).screenshot({ path: path.join(PASTA, `${nome}.png`) });
}

for (const largura of [1440, 390] as const) {
  test.describe(`vínculo de telefone em ${largura}`, () => {
    test.use({ viewport: { width: largura, height: largura === 390 ? 844 : 1000 } });
    test.setTimeout(180_000);

    test.beforeEach(async ({ page }) => {
      mkdirSync(PASTA, { recursive: true });
      // O indicador de desenvolvimento do Next é overlay, não produto.
      await page.addInitScript(() => {
        document.addEventListener("DOMContentLoaded", () => {
          const estilo = document.createElement("style");
          estilo.textContent = "nextjs-portal { display: none !important; }";
          document.head.appendChild(estilo);
        });
      });
      await loginComoAdmin(page, lerCreds());
      await limparVinculos();
    });

    test("estados com dado real", async ({ page }) => {
      // 1. Sem vínculo: banco limpo, GET real. (O estado "carregando" não entra
      //    aqui: prender a rota para fotografar o spinner já atrasava a captura
      //    anterior e derrubava a spec com "Route is already handled"; ele está
      //    coberto pelo teste de componente, onde o tempo é determinístico.)
      await page.goto("/app/settings/security");
      await expect(page.getByTestId(CARD)).toBeVisible();
      await expect(page.getByText(/nenhum telefone vinculado/i)).toBeVisible();
      await capturar(page, `1-sem-vinculo-${largura}`);

      // 2. Pedido pendente semeado como o ingest grava.
      const telefone = telefoneDeTeste();
      await semearVinculo("pending", telefone);
      await page.reload();
      await expect(page.getByText("Pedido de vínculo aguardando você")).toBeVisible({
        timeout: 30_000,
      });
      await capturar(page, `2-pendente-${largura}`);

      // 3. Aprovação: número inteiro só dentro do diálogo.
      await page.getByRole("button", { name: "Revisar e aprovar" }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.screenshot({
        path: path.join(PASTA, `3-aprovacao-com-numero-${largura}.png`),
        fullPage: false,
      });
      await page.keyboard.press("Escape");

      // 4. Vínculo ativo, com aprovação real por TOTP.
      await page.getByRole("button", { name: "Revisar e aprovar" }).click();
      await provarComTotp(page, /^Aprovar este número$/);
      await expect(page.getByText("Número vinculado")).toBeVisible({ timeout: 30_000 });
      await capturar(page, `4-ativo-${largura}`);

      // 5. Erro de leitura: GET abortado no fio. O React Query tenta três vezes.
      await page.route("**/api/v1/me/phone-links", (route) => route.abort("failed"));
      await page.reload();
      await expect(page.getByText(/não foi possível ler o vínculo/i)).toBeVisible({
        timeout: 20_000,
      });
      await capturar(page, `5-erro-${largura}`);
      await page.unroute("**/api/v1/me/phone-links");
    });
  });
}
