import { expect, test } from "@playwright/test";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";

/**
 * O PAINEL DE INDICADORES VALE SÓ PARA A SESSÃO (3.3.0).
 *
 * O que este arquivo prende, e por quê:
 *
 * 1. **Sem persistência.** Remover um widget e recarregar tem de devolver o
 *    painel padrão. O risco que isso cobre é alguém "resolver" a falta de
 *    backend com `localStorage`/`sessionStorage`: o produto passaria a prometer
 *    um salvamento que não existe, e o próximo navegador não veria nada. As
 *    chaves de storage também são conferidas — a única legítima hoje é o tema.
 * 2. **O diálogo diz a verdade.** "Salvar vista" e "Editar painel" precisam
 *    avisar que é só desta sessão; sem isso a tela promete persistência.
 * 3. **Comparar é honesto.** Três períodos, e variação só do mês atual contra o
 *    mesmo mês do ano passado — as outras linhas saem sem percentual.
 * 4. **390 sem overflow horizontal** na aba PAINÉIS.
 */
test.setTimeout(120_000);

test.describe("painel de indicadores — sessão, comparar e 390", () => {
  test("widget removido volta no reload, diálogos avisam, comparar e 390", async ({
    page,
  }, testInfo) => {
    await loginComoAdmin(page, lerCreds());
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/app/indicadores");

    // A aba PAINÉIS é a inicial.
    await expect(page.getByRole("tab", { name: "PAINÉIS" })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    // Evidência do layout largo: gráfico com o resumo dentro do card e a
    // faixa de KPIs abaixo. O anexo vai no relatório do CI.
    const captura1440 = testInfo.outputPath("indicadores-1440.png");
    await page.screenshot({ path: captura1440 });
    await testInfo.attach("indicadores-1440", {
      path: captura1440,
      contentType: "image/png",
    });

    const carteira = page.getByText("CARTEIRA DE CLIENTES", { exact: true });
    await expect(carteira).toBeVisible();

    // Remove a Carteira pelo catálogo (o card tem título, descrição e botão).
    await page.getByTestId("adicionar-indicador").click();
    const dialogoWidgets = page.getByRole("dialog");
    const cardCarteira = dialogoWidgets
      .getByText("Carteira de clientes", { exact: true })
      .locator("xpath=ancestor::div[contains(@class,'rounded-xl')][1]");
    await cardCarteira.getByRole("button", { name: "Remover" }).click();
    await dialogoWidgets.getByRole("button", { name: "Fechar" }).click();
    await expect(carteira).toHaveCount(0);

    // Recarregar devolve o painel PADRÃO: nada foi persistido.
    await page.reload();
    await expect(page.getByText("CARTEIRA DE CLIENTES", { exact: true })).toBeVisible();

    // Nenhuma chave de storage fala de painel/indicador/widget (o tema pode estar lá).
    const chaves = await page.evaluate(() => [
      ...Object.keys(window.localStorage),
      ...Object.keys(window.sessionStorage),
    ]);
    expect(chaves.filter((k) => /painel|indicador|widget|dashboard/i.test(k))).toEqual([]);

    // Salvar vista: o diálogo diz que é só da sessão.
    await page.getByRole("button", { name: "Salvar vista" }).click();
    await expect(page.getByText(/vale só para esta sessão/)).toBeVisible();
    await page.getByRole("button", { name: "Cancelar" }).click();

    // Editar painel: o mesmo aviso.
    await page.getByRole("button", { name: "Ações do painel" }).click();
    await page.getByRole("menuitem", { name: "Editar painel" }).click();
    await expect(page.getByText(/vale só para esta sessão/)).toBeVisible();
    await page.getByRole("button", { name: "Cancelar" }).click();

    // Comparar: 3 períodos e no máximo um percentual (atual × ano passado).
    await page.getByTestId("comparar-periodos").click();
    const dialogoComparar = page.getByRole("dialog");
    await expect(dialogoComparar.getByRole("heading", { name: "Comparar período" })).toBeVisible();
    await expect(dialogoComparar.locator("tbody tr")).toHaveCount(3);
    const tabela = await dialogoComparar.locator("table").innerText();
    expect((tabela.match(/%/g) ?? []).length).toBeLessThanOrEqual(1);
    await dialogoComparar.getByRole("button", { name: "Fechar" }).click();

    // 390: sem overflow horizontal no painel.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expect(page.getByRole("tab", { name: "PAINÉIS" })).toBeVisible();
    const captura390 = testInfo.outputPath("indicadores-390.png");
    await page.screenshot({ path: captura390 });
    await testInfo.attach("indicadores-390", {
      path: captura390,
      contentType: "image/png",
    });
    const larguras = await page.evaluate(() => ({
      doc: document.documentElement.scrollWidth,
      body: document.body.scrollWidth,
      vp: window.innerWidth,
    }));
    expect(larguras.doc, JSON.stringify(larguras)).toBeLessThanOrEqual(larguras.vp + 1);
    expect(larguras.body, JSON.stringify(larguras)).toBeLessThanOrEqual(larguras.vp + 1);
  });
});
