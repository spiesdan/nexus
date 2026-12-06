import { expect, test, type Page } from "@playwright/test";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";
import {
  semearCidade,
  semearPedidoSemCidade,
  semearProdutoDoCenario,
} from "./helpers/indicadores-cidades";

test.setTimeout(300_000);

/**
 * PEDIDOS POR CIDADE — o widget do painel de Indicadores.
 *
 * CONTRATO DE DOM: o card precisa de `data-testid="pedidos-por-cidade"` e uma
 * `<table>` com cabeçalhos textuais (Cidade, UF, Pedidos, Total/Faturado/
 * Recebido, Participação, Clientes). O teste lê as colunas pelo CABEÇALHO, não
 * pela posição, para a ordem visual poder mudar sem apagar a medida.
 *
 * A fixture usa cidades com carimbo: a organização do e2e acumula pedidos de
 * outras specs, então contar o banco inteiro seria uma prova falsa. Os totais
 * de rodapé são comparados com a soma das linhas visíveis — inclusive as de
 * outras specs — e a participação fecha em 100.
 */

type Linha = Record<string, string>;

function chaveDoCabecalho(bruto: string): string {
  const n = bruto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
  if (n === "uf") return "uf";
  if (n.includes("cidade")) return "cidade";
  if (n.includes("pedido")) return "pedidos";
  if (n.includes("faturado")) return "faturado";
  if (n.includes("recebido")) return "recebido";
  if (n.includes("particip")) return "participacao";
  if (n.includes("cliente")) return "clientes";
  if (n.includes("total") || n.includes("valor")) return "total";
  return n;
}

function numero(texto: string): number | null {
  const t = texto.trim();
  if (t === "" || t === "—" || t === "-") return null;
  const limpo = t.replace(/[^\d,.-]/g, "").replace(/\./g, "").replace(",", ".");
  const n = Number(limpo);
  return Number.isFinite(n) ? n : null;
}

async function tabela(page: Page): Promise<{ linhas: Linha[]; widget: ReturnType<Page["getByTestId"]> }> {
  const widget = page.getByTestId("pedidos-por-cidade");
  await expect(widget, "widget Pedidos por cidade ausente").toBeVisible({ timeout: 40_000 });
  const table = widget.getByRole("table");
  await expect(table, "widget sem tabela de cidades").toBeVisible();
  const cabecalhos = (await table.locator("thead th").allInnerTexts()).map(chaveDoCabecalho);
  const linhas: Linha[] = [];
  const rows = table.locator("tbody tr");
  for (let i = 0; i < (await rows.count()); i += 1) {
    const celulas = (await rows.nth(i).locator("td").allInnerTexts()).map((c) => c.trim());
    if (celulas.length === 0) continue;
    const linha: Linha = {};
    cabecalhos.forEach((chave, j) => {
      linha[chave] = celulas[j] ?? "";
    });
    linhas.push(linha);
  }
  return { linhas, widget };
}

function achar(linhas: Linha[], cidade: string, uf?: string | null): Linha {
  const achada = linhas.find((l) => {
    const nome = (l.cidade ?? "").includes(cidade);
    if (!nome) return false;
    if (uf === undefined) return true;
    if (uf === null) return /sem uf/i.test(`${l.cidade} ${l.uf}`);
    // A UF pode estar em coluna própria ou colada no rótulo ("Irati-SC").
    return (l.uf ?? "").toUpperCase() === uf || new RegExp(`\\b${uf}\\b`).test(l.cidade ?? "");
  });
  expect(achada, `linha de ${cidade}${uf ? `/${uf}` : ""} não apareceu: ${JSON.stringify(linhas)}`).toBeTruthy();
  return achada!;
}

async function abrirIndicadores(page: Page, mes?: string) {
  await page.goto(`/app/indicadores${mes ? `?mes=${mes}` : ""}`);
  await expect(page.getByRole("tab", { name: "PAINÉIS" })).toBeVisible({ timeout: 40_000 });
}

test.describe("pedidos por cidade", () => {
  test("3 cidades + Sem cidade: linhas, totais de rodapé e participação 100", async ({ page }) => {
    const carimbo = Date.now();
    await loginComoAdmin(page, lerCreds());
    const produtoId = await semearProdutoDoCenario(page, carimbo);
    const a = await semearCidade(page, produtoId, {
      cidade: `Cidade A ${carimbo}`,
      uf: "SC",
      valores: [10000],
    });
    const b = await semearCidade(page, produtoId, {
      cidade: `Cidade B ${carimbo}`,
      uf: "PR",
      valores: [20000, 30000],
    });
    const c = await semearCidade(page, produtoId, {
      cidade: `Cidade C ${carimbo}`,
      uf: "SC",
      valores: [40000],
    });
    await semearPedidoSemCidade(page, produtoId, `Sem cidade ${carimbo}`, 50000);

    await abrirIndicadores(page);
    const { linhas } = await tabela(page);

    for (const cidade of [a, b, c]) {
      const linha = achar(linhas, cidade.cidade, cidade.uf);
      expect(numero(linha.pedidos!), `${cidade.cidade}: pedidos`).toBe(cidade.pedidos.length);
      expect(numero(linha.total!), `${cidade.cidade}: total`).toBe(
        cidade.pedidos.reduce((s, p) => s + p.totalCents, 0),
      );
    }
    achar(linhas, "Sem cidade", null);

    const corpo = linhas.filter((l) => !/^total$/i.test((l.cidade ?? "").trim()));
    const rodape = linhas.find((l) => /^total$/i.test((l.cidade ?? "").trim()));
    expect(rodape, "linha de Total do rodapé ausente").toBeTruthy();
    const soma = (coluna: string) => corpo.reduce((s, l) => s + (numero(l[coluna] ?? "") ?? 0), 0);
    for (const coluna of ["pedidos", "total", "faturado", "recebido", "clientes"]) {
      expect(numero(rodape![coluna] ?? ""), `rodapé ${coluna}`).toBe(soma(coluna));
    }
    const participacao = corpo.reduce((s, l) => s + (numero(l.participacao ?? "") ?? 0), 0);
    expect(participacao, "participação das linhas").toBeCloseTo(100, 1);

    // O toggle Hoje/Mês faz parte do contrato do widget.
    await expect(page.getByRole("tab", { name: "Hoje" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Mês" })).toBeVisible();
  });

  test("estado vazio: mês sem pedido mostra mensagem, não zero enganoso", async ({ page }) => {
    await loginComoAdmin(page, lerCreds());
    await abrirIndicadores(page, "2099-01");
    const { widget } = await tabela(page);
    await expect(widget.getByText("Nenhum pedido no mês.", { exact: true })).toBeVisible();
    await expect(widget.getByText(/^Total$/)).toHaveCount(0);
  });

  test("drill-down: cidade abre os pedidos dela; Sem cidade abre os clientes sem cidade", async ({
    page,
  }) => {
    const carimbo = Date.now();
    await loginComoAdmin(page, lerCreds());
    const produtoId = await semearProdutoDoCenario(page, carimbo);
    const a = await semearCidade(page, produtoId, {
      cidade: `Drill A ${carimbo}`,
      uf: "SC",
      valores: [10000],
    });
    const b = await semearCidade(page, produtoId, {
      cidade: `Drill B ${carimbo}`,
      uf: "PR",
      valores: [20000],
    });
    await semearPedidoSemCidade(page, produtoId, `Sem cidade drill ${carimbo}`, 30000);

    await abrirIndicadores(page);
    const { linhas, widget } = await tabela(page);
    const linhaA = achar(linhas, a.cidade, "SC");
    await widget.getByRole("row").filter({ hasText: linhaA.cidade }).click();
    await expect(page).toHaveURL(new RegExp(`cidade=${encodeURIComponent(a.cidade)}`));
    await expect(page.getByText(`Cliente ${a.cidade} SC`, { exact: false })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText(`Cliente ${b.cidade} PR`, { exact: false })).toHaveCount(0);

    await abrirIndicadores(page);
    const { linhas: linhas2, widget: widget2 } = await tabela(page);
    const semCidade = achar(linhas2, "Sem cidade", null);
    await widget2.getByRole("row").filter({ hasText: semCidade.cidade }).click();
    await expect(page.getByText("Sem cidade", { exact: false }).first()).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText(`Sem cidade drill ${carimbo}`, { exact: false })).toBeVisible();
    await expect(page.getByText(`Cliente ${a.cidade} SC`, { exact: false })).toHaveCount(0);
  });

  test("teclado: linha tem nome acessível e abre com Enter e Espaço", async ({ page }) => {
    const carimbo = Date.now();
    await loginComoAdmin(page, lerCreds());
    const produtoId = await semearProdutoDoCenario(page, carimbo);
    const cidade = await semearCidade(page, produtoId, {
      cidade: `Teclado ${carimbo}`,
      uf: "SC",
      valores: [15000],
    });

    await abrirIndicadores(page);
    const { linhas, widget } = await tabela(page);
    const linha = achar(linhas, cidade.cidade, "SC");
    const row = widget.getByRole("row").filter({ hasText: linha.cidade });
    await expect(row).toHaveAccessibleName(new RegExp(cidade.cidade));

    await row.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`cidade=${encodeURIComponent(cidade.cidade)}`));

    await abrirIndicadores(page);
    const { linhas: linhas2, widget: widget2 } = await tabela(page);
    const linha2 = achar(linhas2, cidade.cidade, "SC");
    const row2 = widget2.getByRole("row").filter({ hasText: linha2.cidade });
    await row2.focus();
    await page.keyboard.press("Space");
    await expect(page).toHaveURL(new RegExp(`cidade=${encodeURIComponent(cidade.cidade)}`));
  });

  test("390: colunas essenciais visíveis e sem overflow horizontal", async ({ page }) => {
    const carimbo = Date.now();
    await loginComoAdmin(page, lerCreds());
    const produtoId = await semearProdutoDoCenario(page, carimbo);
    await semearCidade(page, produtoId, {
      cidade: `Mobile ${carimbo}`,
      uf: "SC",
      valores: [10000],
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await abrirIndicadores(page);
    const { widget } = await tabela(page);
    for (const nome of ["Cidade", "Pedidos", "Recebido"]) {
      await expect(widget.getByRole("columnheader", { name: new RegExp(nome, "i") })).toBeVisible();
    }
    const largura = await page.evaluate(() => ({
      doc: document.documentElement.scrollWidth,
      body: document.body.scrollWidth,
      vp: window.innerWidth,
    }));
    expect(largura.doc, JSON.stringify(largura)).toBeLessThanOrEqual(391);
    expect(largura.body, JSON.stringify(largura)).toBeLessThanOrEqual(391);
    const captura = test.info().outputPath("pedidos-por-cidade-390.png");
    await page.screenshot({ path: captura });
    await test.info().attach("pedidos-por-cidade-390", { path: captura, contentType: "image/png" });
  });

  test("Recebido: título sem pagamento é R$ 0,00; cidade sem título é —", async ({ page }) => {
    const carimbo = Date.now();
    await loginComoAdmin(page, lerCreds());
    const produtoId = await semearProdutoDoCenario(page, carimbo);
    const comTitulo = await semearCidade(page, produtoId, {
      cidade: `Titulo ${carimbo}`,
      uf: "SC",
      valores: [10000],
      comTitulo: true,
    });
    const semTitulo = await semearCidade(page, produtoId, {
      cidade: `Sem titulo ${carimbo}`,
      uf: "PR",
      valores: [20000],
    });

    await abrirIndicadores(page);
    const { linhas } = await tabela(page);
    const linhaCom = achar(linhas, comTitulo.cidade, "SC");
    const linhaSem = achar(linhas, semTitulo.cidade, "PR");
    expect((linhaCom.recebido ?? "").replace(/\s/g, "")).toBe("R$0,00");
    expect((linhaSem.recebido ?? "").trim()).toBe("—");
  });

  test("UF: Irati-SC e Irati-PR são linhas separadas com marca textual, sem somar", async ({
    page,
  }) => {
    const carimbo = Date.now();
    await loginComoAdmin(page, lerCreds());
    const produtoId = await semearProdutoDoCenario(page, carimbo);
    const cidade = `Irati QA ${carimbo}`;
    const sc = await semearCidade(page, produtoId, { cidade, uf: "SC", valores: [10000] });
    const pr = await semearCidade(page, produtoId, { cidade, uf: "PR", valores: [20000, 30000] });
    const semUf = await semearCidade(page, produtoId, { cidade, uf: null, valores: [40000] });

    await abrirIndicadores(page);
    const { linhas } = await tabela(page);
    const linhaSc = achar(linhas, cidade, "SC");
    const linhaPr = achar(linhas, cidade, "PR");
    const linhaSemUf = achar(linhas, cidade, null);

    expect(numero(linhaSc.pedidos!)).toBe(sc.pedidos.length);
    expect(numero(linhaPr.pedidos!)).toBe(pr.pedidos.length);
    expect(numero(linhaSemUf.pedidos!)).toBe(semUf.pedidos.length);
    for (const linha of [linhaSc, linhaPr]) {
      expect(JSON.stringify(linha)).toContain("UF divergente no cadastro");
    }
    expect(`${linhaSemUf.cidade} ${linhaSemUf.uf}`.toLowerCase()).toContain("sem uf");
  });

  test("UF: clicar Irati-PR abre só os pedidos dela, com a UF no filtro", async ({ page }) => {
    const carimbo = Date.now();
    await loginComoAdmin(page, lerCreds());
    const produtoId = await semearProdutoDoCenario(page, carimbo);
    const cidade = `Irati Clique ${carimbo}`;
    await semearCidade(page, produtoId, { cidade, uf: "SC", valores: [10000] });
    await semearCidade(page, produtoId, { cidade, uf: "PR", valores: [20000] });

    await abrirIndicadores(page);
    const { linhas, widget } = await tabela(page);
    const linhaPr = achar(linhas, cidade, "PR");
    await widget.getByRole("row").filter({ hasText: linhaPr.cidade }).filter({ hasText: "PR" }).click();
    await expect(page).toHaveURL(new RegExp(`cidade=${encodeURIComponent(cidade)}`));
    await expect(page).toHaveURL(/uf=PR/);
    await expect(page.getByText(`Cliente ${cidade} PR`, { exact: false })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText(`Cliente ${cidade} SC`, { exact: false })).toHaveCount(0);
  });
});
