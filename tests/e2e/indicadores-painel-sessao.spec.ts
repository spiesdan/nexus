import { expect, test, type Page } from "@playwright/test";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";

/**
 * MEDE O EIXO RENDERIZADO — não o planejador.
 *
 * O defeito era o texto de 8,5 px do viewBox virar 7–8 px na tela. Aqui a
 * prova é `getBoundingClientRect`: altura mínima >= 10 px, todas as marcas
 * do mês presentes, fileiras conforme a largura e zero sobreposição dentro
 * da mesma fileira. O resultado vai anexado ao relatório do CI.
 */
async function medirEixo(page: Page) {
  // Escopo no conteúdo visível (#conteudo): o streaming SSR do React 19 deixa
  // por um instante um segmento `<div hidden id="S:N">` fora do main com uma
  // cópia não hidratada do gráfico (data-medido="0", viewBox 680×300 do SSR).
  // O locator global por testid resolvia os dois nós no CI lento (strict mode
  // violation); o nó oculto não é render nem entra na árvore de acessibilidade.
  const svg = page.locator("#conteudo").getByTestId("svg-vendas");
  await expect(svg).toHaveCount(1);
  // Espera o ResizeObserver: no primeiro frame o SVG usa a largura de SSR e
  // o texto ainda escala. Só mede depois que o card foi lido em px reais.
  await expect(svg).toHaveAttribute("data-medido", "1");
  const rotulos = svg.locator('[data-testid="eixo-x-rotulo"]');
  await expect(rotulos.first()).toBeVisible();
  const itens = await rotulos.evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return {
        x: r.x,
        y: r.y,
        w: r.width,
        h: r.height,
        fileira: el.getAttribute("data-fileira") ?? "0",
      };
    }),
  );
  expect(itens.length, "marcas do mês").toBeGreaterThanOrEqual(28);
  const alturaMin = Math.min(...itens.map((i) => i.h));
  expect(alturaMin, `altura mínima: ${alturaMin}px`).toBeGreaterThanOrEqual(10);

  for (const fileira of ["0", "1"]) {
    const linha = itens.filter((i) => i.fileira === fileira).sort((a, b) => a.x - b.x);
    for (let i = 1; i < linha.length; i++) {
      const anterior = linha[i - 1]!;
      const atual = linha[i]!;
      expect(
        atual.x,
        `sobreposição na fileira ${fileira}: ${anterior.x + anterior.w} > ${atual.x}`,
      ).toBeGreaterThanOrEqual(anterior.x + anterior.w - 0.5);
    }
  }

  return {
    marcas: itens.length,
    alturaMinima: Math.round(alturaMin * 10) / 10,
    fileiras: new Set(itens.map((i) => i.fileira)).size,
    folgaMinima: Math.round(
      Math.min(
        ...["0", "1"].flatMap((f) => {
          const linha = itens.filter((i) => i.fileira === f).sort((a, b) => a.x - b.x);
          return linha.slice(1).map((i, n) => i.x - (linha[n] as { x: number }).x);
        }),
      ),
    ),
  };
}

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
    const eixo1440 = await medirEixo(page);
    expect(eixo1440.fileiras, "1440: uma fileira").toBe(1);
    await testInfo.attach("eixo-1440.json", {
      body: JSON.stringify(eixo1440),
      contentType: "application/json",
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
    // O Dialog tem o botão de ação "Fechar" no rodapé e o X com aria-label
    // "Fechar" (D1-06); o primeiro é o do rodapé.
    await dialogoWidgets.getByRole("button", { name: "Fechar", exact: true }).first().click();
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
    await dialogoComparar.getByRole("button", { name: "Fechar", exact: true }).first().click();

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
    const eixo390 = await medirEixo(page);
    expect(eixo390.fileiras, "390: duas fileiras").toBe(2);
    await testInfo.attach("eixo-390.json", {
      body: JSON.stringify(eixo390),
      contentType: "application/json",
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
