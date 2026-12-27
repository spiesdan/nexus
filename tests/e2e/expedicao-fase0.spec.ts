import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const AMOSTRA = "Dados de exemplo: esta tela não mostra cargas reais.";

test.describe("P3-Fase 0 — Expedição sintética", () => {
  test("/ajuda/sobre é pública, renderiza no servidor e não tem violação axe", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/ajuda/sobre");
    await expect(page.getByRole("heading", { name: "Sobre e licenças" })).toBeVisible();
    const html = await page.content();
    expect(html).toContain("Código-fonte (AGPL)");
    expect(html).toContain("Sobre e licenças");
    expect(html).toContain("Controlador e privacidade");
    expect(html).toContain("Não configurado");
    const atribuicao =
      "Derivado de Fleetbase/Fleet-Ops (copyright Fleetbase Pte Ltd. e autores), sob AGPL-3.0-or-later; não afiliado nem endossado pela Fleetbase.";
    expect(html.split(atribuicao).length - 1).toBe(1);

    const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
    expect(violations, JSON.stringify(violations, null, 2)).toEqual([]);
  });

  test("lista, filtro, drawer, timeline e Esc com retorno de foco", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginComoAdmin(page, lerCreds());
    await page.goto("/app/expedicao/fase0");

    await expect(page.getByTestId("faixa-amostra-fase0")).toHaveText(AMOSTRA);
    await expect(page.getByRole("heading", { level: 1, name: "Expedição" })).toBeVisible();
    await expect(page.getByTestId("lista-cargas").getByRole("article")).toHaveCount(4);
    await expect(page.getByTestId("mesa-fase0")).toContainText("Sem sinal há 18 min · última posição às 08:42");
    await expect(page.getByTestId("mesa-fase0")).toContainText("Sem posição recebida");
    await expect(page.getByTestId("mapa-modo-simplificado")).toHaveText(
      "Mapa em modo simplificado · OpenStreetMap",
    );
    await expect(page.getByText("© OpenStreetMap contributors")).toBeVisible();

    // S-03: filtro sem resultado mantém filtros e oferece limpar.
    await page.getByLabel("Buscar carga").fill("nao-existe-xyz");
    await expect(page.getByText("Nenhum resultado para este filtro.")).toBeVisible();
    await page.getByRole("button", { name: "Limpar filtros" }).first().click();
    await expect(page.getByTestId("lista-cargas").getByRole("article")).toHaveCount(4);

    // Drawer em 3ª coluna + timeline humana; Esc fecha e devolve foco.
    const gatilho = page.getByTestId("lista-cargas").getByRole("button", { name: "Ver detalhes" }).first();
    await gatilho.click();
    await expect(page.getByTestId("drawer-carga")).toBeVisible();
    await expect(page.getByTestId("drawer-carga")).toContainText("Detalhes da carga");
    await expect(page.getByTestId("drawer-carga")).toContainText("Carga criada");
    await expect(page.getByTestId("drawer-carga")).toContainText("Evento registrado");
    await expect(page.getByTestId("drawer-carga")).not.toContainText("shipment.");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("drawer-carga")).toHaveCount(0);
    await expect(gatilho).toBeFocused();

    const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
    expect(violations, JSON.stringify(violations, null, 2)).toEqual([]);
  });

  test("estados honestos S-01/S-02/S-04/S-07/S-10/S-13", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await loginComoAdmin(page, lerCreds());

    await page.goto("/app/expedicao/fase0?estado=carregando");
    await expect(page.getByRole("status")).toHaveText("Carregando…");
    await expect(page.getByTestId("faixa-amostra-fase0")).toHaveText(AMOSTRA);

    await page.goto("/app/expedicao/fase0?estado=vazio");
    await expect(page.getByText("Nenhuma carga para acompanhar")).toBeVisible();
    await expect(page.getByText("As cargas criadas para esta organização aparecem aqui.")).toBeVisible();
    await expect(page.getByTestId("faixa-amostra-fase0")).toHaveText(AMOSTRA);

    await page.goto("/app/expedicao/fase0?estado=erro");
    await expect(
      page.getByText("Não foi possível carregar as cargas agora. Tente novamente em instantes."),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Tentar novamente" })).toBeVisible();
    await expect(page.getByTestId("faixa-amostra-fase0")).toHaveText(AMOSTRA);

    await page.goto("/app/expedicao/fase0?estado=erro-rede");
    await expect(
      page.getByText("Não foi possível conectar ao serviço. Verifique sua conexão e tente novamente."),
    ).toBeVisible();

    await page.goto("/app/expedicao/fase0?carga=nao-existe");
    await expect(page.getByText("Carga não encontrada")).toBeVisible();
    await expect(page.getByText("Esta carga não existe ou não está disponível para esta organização.")).toBeVisible();
    await expect(page.getByTestId("sheet-carga")).toContainText(AMOSTRA);
    await page.getByRole("button", { name: "Voltar para a lista" }).click();
    await expect(page.getByTestId("sheet-carga")).toHaveCount(0);

    const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
    expect(violations, JSON.stringify(violations, null, 2)).toEqual([]);
  });
});
