/**
 * A FILA DA NOVA CARGA COM 205 PEDIDOS ELEGÍVEIS — medido no DOM, não na conta pura.
 *
 * O defeito que o #991 conserta só existe no encontro de três coisas: o banco
 * com mais de 200 elegíveis, o `count` exato na consulta e a tela paginando de
 * 50 em 50. Nenhuma delas aparece nos testes de `resumoDaPagina`; por isso este
 * spec entra pelo navegador.
 *
 * O conjunto é isolado por um prefixo único no nome do cliente: a organização
 * do e2e acumula pedidos de outras specs, e a busca remota por esse prefixo
 * devolve exatamente os 205 semeados aqui. É esse conjunto que o cabeçalho diz
 * ter, que a paginação percorre e sobre o qual a seleção trabalha.
 *
 * Nota de aritmética: a página é de 50, então o 201º ao 205º ficam na PÁGINA 5.
 * A prova cobre as duas leituras do aceite: a página 2 não repete a 1, e a
 * última página traz exatamente os 5 restantes — percorrer as 5 páginas soma
 * os 205 sem um único id repetido.
 */
import { expect, test, type Page } from "@playwright/test";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";
import { semearPedidosEmFila } from "./helpers/pedidos";

test.setTimeout(300_000);

const TOTAL = 205;
const PAGINA = 50;
const PREFIXO = `Fila205 ${Date.now()}`;

let numeros: number[] = [];

test.beforeAll(async ({ browser }, testInfo) => {
  // 205 POSTs em série: o tempo é de semeadura, não de tela.
  testInfo.setTimeout(240_000);
  const baseURL = testInfo.project.use.baseURL ?? "http://localhost:3001";
  const contexto = await browser.newContext({ baseURL });
  const page = await contexto.newPage();
  try {
    await loginComoAdmin(page, lerCreds());
    ({ numeros } = await semearPedidosEmFila(page, PREFIXO, TOTAL, { concorrencia: 8 }));
  } finally {
    await page.close();
    await contexto.close();
  }
});

async function entrar(page: Page): Promise<void> {
  await loginComoAdmin(page, lerCreds());
}

async function abrir(page: Page, pagina = 1, termo = PREFIXO): Promise<void> {
  const params = new URLSearchParams({ q: termo });
  if (pagina > 1) params.set("pagina", String(pagina));
  await page.goto(`/app/expedicao/nova?${params.toString()}`);
  await expect(page.getByTestId("carga-total-fila")).toBeVisible({ timeout: 30_000 });
}

/** Os números dos pedidos renderizados na página atual, na ordem da lista. */
function numerosDaPagina(page: Page): Promise<number[]> {
  return page.locator('[data-testid^="carga-pedido-"]').evaluateAll((elementos) =>
    elementos.map((el) => Number((el.getAttribute("data-testid") ?? "").replace("carga-pedido-", ""))),
  );
}

test("o cabeçalho mostra o total real da fila, 205 — não 200", async ({ page }) => {
  await entrar(page);
  await abrir(page);

  await expect(page.getByTestId("carga-total-fila")).toHaveText("205 pedidos na fila");
  await expect(page.getByTestId("carga-fila-conta")).toHaveText(
    `Mostrando ${PAGINA} de ${TOTAL} · página 1 de 5`,
  );
  await expect(page.locator('[data-testid^="carga-pedido-"]')).toHaveCount(PAGINA);
  await expect(page.getByTestId("carga-fila-paginacao")).toContainText("Página 1 de 5");
});

test("a página 2 não repete a página 1 e o 201º ao 205º estão na página 5", async ({ page }) => {
  await entrar(page);
  await abrir(page);

  const pagina1 = await numerosDaPagina(page);
  expect(pagina1).toHaveLength(PAGINA);
  expect(new Set(pagina1).size).toBe(PAGINA);

  // Página 2 pelo LINK, como o operador faz.
  await page.getByRole("link", { name: "Próxima" }).click();
  await page.waitForURL(/pagina=2/);
  const pagina2 = await numerosDaPagina(page);
  expect(pagina2).toHaveLength(PAGINA);
  expect(pagina2.some((n) => pagina1.includes(n)), "a página 2 repetiu um id da página 1").toBe(
    false,
  );

  // Percorre 1..5: 205 ids, todos distintos e todos os semeados. A página 5
  // (posições 201 a 205) é a que traz os 5 restantes.
  const vistas: number[] = [];
  for (let p = 1; p <= 5; p += 1) {
    await abrir(page, p);
    vistas.push(...(await numerosDaPagina(page)));
    if (p > 1) {
      await expect(page.getByTestId("carga-fila-paginacao")).toContainText(`Página ${p} de 5`);
    }
  }
  expect(vistas).toHaveLength(TOTAL);
  expect(new Set(vistas).size).toBe(TOTAL);
  expect([...vistas].sort((a, b) => a - b)).toEqual([...numeros].sort((a, b) => a - b));

  await abrir(page, 5);
  const ultima = await numerosDaPagina(page);
  expect(ultima).toHaveLength(5);
  expect(ultima.some((n) => pagina1.includes(n)), "a última página repetiu id da página 1").toBe(
    false,
  );
});

test("3 marcados sobrevivem a paginar, voltar e buscar", async ({ page }) => {
  await entrar(page);
  await abrir(page);

  const marcados = (await numerosDaPagina(page)).slice(0, 3);
  // Clique, não `.check()`: o marcado sai da lista no mesmo render (ele passa
  // para o resumo), e o `check()` ficaria esperando um elemento que desmontou.
  for (const numero of marcados) {
    await page.getByTestId(`carga-pedido-${numero}`).click();
    await expect(page.getByTestId(`carga-selecionado-${numero}`)).toBeVisible();
  }
  await expect(page.locator('[data-testid^="carga-selecionado-"]')).toHaveCount(3);

  await page.getByRole("link", { name: "Próxima" }).click();
  await page.waitForURL(/pagina=2/);
  await expect(page.locator('[data-testid^="carga-selecionado-"]')).toHaveCount(3);
  for (const numero of marcados) {
    await expect(page.getByTestId(`carga-selecionado-${numero}`)).toBeVisible();
  }

  await page.getByRole("link", { name: "Anterior" }).click();
  await page.waitForURL((url) => url.pathname === "/app/expedicao/nova" && !url.search.includes("pagina=2"));
  for (const numero of marcados) {
    await expect(page.getByTestId(`carga-selecionado-${numero}`)).toBeVisible();
  }

  // Busca remota por um dos marcados: ele sai da lista (já está na carga), e
  // os três continuam no resumo — o filtro não apaga a seleção.
  await page.getByTestId("carga-busca").fill(String(marcados[0]));
  await page.getByRole("button", { name: "Buscar na fila inteira" }).click();
  await expect(page).toHaveURL(new RegExp(`q=${marcados[0]}`));
  await expect(page.locator('[data-testid^="carga-selecionado-"]')).toHaveCount(3);
  for (const numero of marcados) {
    await expect(page.getByTestId(`carga-selecionado-${numero}`)).toBeVisible();
  }
});

test('"selecionar todos" declara o escopo da página e permite desfazer', async ({ page }) => {
  await entrar(page);
  await abrir(page);

  const botao = page.getByTestId("carga-selecionar-filtrados");
  // O escopo é dito ANTES do clique: 50 desta página, com o total de 205 à vista.
  await expect(botao).toHaveText(`Selecionar os ${PAGINA} filtrados desta página`);
  await expect(page.getByTestId("carga-total-fila")).toHaveText("205 pedidos na fila");
  await expect(page.getByTestId("carga-fila-conta")).toContainText(`de ${TOTAL}`);

  await botao.click();
  await expect(page.locator('[data-testid^="carga-selecionado-"]')).toHaveCount(PAGINA);
  const desfazer = page.getByTestId("carga-desfazer-selecao");
  await expect(desfazer).toHaveText(`Desfazer seleção (${PAGINA})`);

  await desfazer.click();
  await expect(page.locator('[data-testid^="carga-selecionado-"]')).toHaveCount(0);
  await expect(botao).toHaveText(`Selecionar os ${PAGINA} filtrados desta página`);
});
