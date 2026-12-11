import { expect, test } from "@playwright/test";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";

/**
 * RELATÓRIO DIÁRIO DAS 18:00 — a tela que liga o motor.
 *
 * O envio entrou na 4.3.0 e lia `organizations.settings.relatorio_diario`, mas
 * não havia onde ligar: a instalação nova ficava com 0 organizações ativas. A
 * rota `GET/PATCH /api/v1/settings/relatorio-diario` vem do #1212, que é a base
 * desta tela.
 *
 * Esta spec mede contra o produto, sem mock na jornada: ela grava, recarrega e
 * confere o que ficou no banco. Só a recusa da API é forçada por `page.route` —
 * o 403 de quem não administra —, porque o admin do seed não pode virar manager
 * no meio do teste.
 */

test.use({ viewport: { width: 1440, height: 900 } });
test.setTimeout(180_000);

const CARD = "cartao-relatorio-diario";
const INTERRUPTOR = "interruptor-relatorio-diario";

test("settings: liga, desliga e guarda quem recebe o relatório das 18:00", async ({ page }) => {
  await loginComoAdmin(page, lerCreds());
  await page.goto("/app/settings/relatorios");

  const card = page.getByTestId(CARD);
  await expect(card, "o cartão do relatório diário aparece em Configurações").toBeVisible({
    timeout: 30_000,
  });
  // O GET do #1212 responde; se a leitura falhar a tela mostra "Tentar de novo".
  await expect(card.getByText("Não foi possível ler o relatório diário")).toHaveCount(0);

  // Roda mais de uma vez no mesmo banco: se já houver destinatário, o botão
  // muda de rótulo. O nome recebe carimbo para a asserção não casar resto.
  const nome = `Dono E2E ${Date.now().toString().slice(-6)}`;
  const telefone = "(47) 99675-1010";

  await card.getByRole("button", { name: /(Configurar|Editar) quem recebe/ }).click();
  const formulario = page.getByTestId("form-relatorio-diario");
  await expect(formulario).toBeVisible();
  await page.locator("#relatorio-nome").fill(nome);
  await page.locator("#relatorio-telefone").fill(telefone);
  await formulario.getByRole("button", { name: /^Salvar$/ }).click();

  // Gravou de verdade: o toast só sai depois do 200 do PATCH, e o cartão passa
  // a mostrar o destinatário, o número MASCARADO e a hora fixa.
  await expect(page.getByText("Relatório diário salvo.", { exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await expect(card.getByText("Ligado", { exact: true })).toBeVisible();
  await expect(card.getByText(nome)).toBeVisible();
  await expect(card.getByText(/^\(\*\*\) \*\*\*\*-\d{4}$/)).toBeVisible();
  await expect(card.getByText(/Todo dia às 18:00/)).toBeVisible();

  // Persistiu: o horário e o destinatário voltam do GET no reload, não do estado
  // do componente.
  await page.reload();
  await expect(card.getByText("Ligado", { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(card.getByText(nome)).toBeVisible();
  await expect(card.getByText(/^\(\*\*\) \*\*\*\*-\d{4}$/)).toBeVisible();
  await expect(card.getByText(/Todo dia às 18:00/)).toBeVisible();

  // Desligar é um clique, sem redigitar telefone. O número continua guardado.
  await page.getByTestId(INTERRUPTOR).click();
  await expect(page.getByText("Relatório diário desligado.", { exact: true })).toBeVisible();
  await expect(card.getByText("Desligado", { exact: true })).toBeVisible();
  await expect(card.getByText(/Desligado: nada é enviado enquanto o interruptor estiver desligado/)).toBeVisible();

  await page.reload();
  await expect(card.getByText("Desligado", { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(card.getByText(nome)).toBeVisible();

  // Religar também é um clique: o telefone salvo continua bastando.
  await page.getByTestId(INTERRUPTOR).click();
  await expect(page.getByText("Relatório diário ligado.", { exact: true })).toBeVisible();
  await expect(card.getByText("Ligado", { exact: true })).toBeVisible();

  // A recusa da API vira frase legível e nada muda na tela: o badge continua
  // "Ligado" porque o PATCH não passou.
  await page.route("**/api/v1/settings/relatorio-diario", async (route) => {
    if (route.request().method() !== "PATCH") {
      await route.continue();
      return;
    }
    await route.fulfill({
      status: 403,
      contentType: "application/json",
      body: JSON.stringify({
        error: {
          code: "forbidden_role",
          message: "Só quem administra a empresa pode mudar isso.",
          request_id: "e2e-recusa",
        },
      }),
    });
  });
  await page.getByTestId(INTERRUPTOR).click();
  await expect(page.getByText("Só quem administra a empresa pode mudar isso.")).toBeVisible({
    timeout: 15_000,
  });
  await expect(card.getByText("Ligado", { exact: true })).toBeVisible();

  await page.screenshot({
    path: test.info().outputPath("relatorio-diario-1440.png"),
    fullPage: false,
  });
});
