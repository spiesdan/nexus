import { expect, test, type Page } from "@playwright/test";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";
import {
  marcarPedidoFaturado,
  moverPedidoParaData,
  pagarTitulo,
  semearCidade,
  semearPedidoSemCidade,
  semearProdutoDoCenario,
} from "./helpers/indicadores-cidades";

test.setTimeout(300_000);

/**
 * PEDIDOS POR CIDADE — o widget do painel de Indicadores.
 *
 * CONTRATO DE DOM: o card precisa de `data-testid="pedidos-por-cidade"` e uma
 * `<table>` com cabeçalhos textuais (Cidade, UF, Pedidos, Valor, Faturado,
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
  if (n.includes("valor")) return "valor";
  return n;
}

function numero(texto: string): number | null {
  const t = texto.trim();
  if (t === "" || t === "—" || t === "-") return null;
  const limpo = t
    .replace(/[^\d,.-]/g, "")
    .replace(/\./g, "")
    .replace(",", ".");
  const n = Number(limpo);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

type Alvo = { cidade: string; uf?: string | null };

function casa(linha: Linha, cidade: string, uf?: string | null): boolean {
  if (!(linha.cidade ?? "").includes(cidade)) return false;
  if (uf === undefined) return true;
  if (uf === null) return /sem uf/i.test(`${linha.cidade} ${linha.uf}`);
  // A UF pode estar em coluna própria ou colada no rótulo ("Irati-SC").
  return (
    (linha.uf ?? "").toUpperCase() === uf ||
    new RegExp(`\\b${uf}\\b`).test(linha.cidade ?? "")
  );
}

async function lerTabela(
  page: Page,
): Promise<{ linhas: Linha[]; widget: ReturnType<Page["getByTestId"]> }> {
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

/**
 * A tabela abre em Top 10 por faturamento. A base do e2e é reutilizada e pode
 * ter 10+ cidades faturadas; a cidade semeada pode estar fora da primeira
 * página. Só aí — quando um alvo do caso não está visível — clica "Ver todas".
 * A base limpa continua sem o clique, e o Top 10 não é contornado à toa.
 */
async function tabela(
  page: Page,
  alvos: Alvo[] = [],
): Promise<{ linhas: Linha[]; widget: ReturnType<Page["getByTestId"]> }> {
  const inicial = await lerTabela(page);
  const faltando = alvos.some((a) => !inicial.linhas.some((l) => casa(l, a.cidade, a.uf)));
  if (!faltando) return inicial;

  const verTodas = inicial.widget.getByRole("button", { name: /^Ver todas/i });
  if ((await verTodas.count()) === 0 || !(await verTodas.isVisible())) return inicial;

  await verTodas.click();
  await expect(
    inicial.widget.getByRole("button", { name: /Mostrar as 10 maiores/i }),
    "Ver todas não expandiu a tabela",
  ).toBeVisible({ timeout: 10_000 });
  return lerTabela(page);
}

function achar(linhas: Linha[], cidade: string, uf?: string | null): Linha {
  const achada = linhas.find((l) => casa(l, cidade, uf));
  expect(
    achada,
    `linha de ${cidade}${uf ? `/${uf}` : ""} não apareceu: ${JSON.stringify(linhas)}`,
  ).toBeTruthy();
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
    const { linhas, widget } = await tabela(page, [
      { cidade: a.cidade, uf: a.uf },
      { cidade: b.cidade, uf: b.uf },
      { cidade: c.cidade, uf: c.uf },
      { cidade: "Sem cidade", uf: null },
    ]);
    await expect(
      widget.getByRole("columnheader", { name: /^valor$/i }),
      "a coluna Valor é a base visível da participação",
    ).toBeVisible();

    for (const cidade of [a, b, c]) {
      const linha = achar(linhas, cidade.cidade, cidade.uf);
      expect(numero(linha.pedidos!), `${cidade.cidade}: pedidos`).toBe(cidade.pedidos.length);
      expect(numero(linha.valor!), `${cidade.cidade}: valor`).toBe(
        cidade.pedidos.reduce((s, p) => s + p.totalCents, 0) / 100,
      );
    }
    achar(linhas, "Sem cidade", null);

    const corpo = linhas.filter((l) => !/^total$/i.test((l.cidade ?? "").trim()));
    const rodape = linhas.find((l) => /^total$/i.test((l.cidade ?? "").trim()));
    expect(rodape, "linha de Total do rodapé ausente").toBeTruthy();
    const soma = (coluna: string) =>
      Math.round(corpo.reduce((s, l) => s + (numero(l[coluna] ?? "") ?? 0), 0) * 100) / 100;
    for (const coluna of ["pedidos", "valor", "faturado", "recebido", "clientes"]) {
      expect(numero(rodape![coluna] ?? ""), `rodapé ${coluna}`).toBe(soma(coluna));
    }
    const participacao = corpo.reduce((s, l) => s + (numero(l.participacao ?? "") ?? 0), 0);
    expect(participacao, "participação das linhas").toBeCloseTo(100, 1);
  });

  test("Hoje × Mês: números diferentes e Recebido do dia pelo pedido do dia", async ({ page }) => {
    const carimbo = Date.now();
    await loginComoAdmin(page, lerCreds());
    const produtoId = await semearProdutoDoCenario(page, carimbo);
    const hoje = new Date();
    const dia = hoje.getDate();
    // Sempre um dia DIFERENTE de hoje e dentro do mês corrente. Se hoje é dia
    // 1, usa o 2; senão usa o 1. O pedido do outro dia entra no Mês e não em Hoje.
    const outroDia = dia === 1 ? 2 : 1;
    const mes = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, "0")}`;
    const dataDoOutroDia = `${mes}-${String(outroDia).padStart(2, "0")}T12:00:00.000Z`;

    const doDia = await semearCidade(page, produtoId, {
      cidade: `Hoje ${carimbo}`,
      uf: "SC",
      valores: [10000],
      comTitulo: true,
    });
    await marcarPedidoFaturado(doDia.pedidos[0]!.id);
    // Pagamento em OUTRA data: o recebido de Hoje é do pedido criado hoje.
    await pagarTitulo(
      page,
      doDia.tituloId!,
      doDia.pedidos[0]!.totalCents,
      new Date(Date.now() - 86_400_000).toISOString(),
    );

    const doMes = await semearCidade(page, produtoId, {
      cidade: `Mes ${carimbo}`,
      uf: "PR",
      valores: [20000],
    });
    await marcarPedidoFaturado(doMes.pedidos[0]!.id);
    await moverPedidoParaData(doMes.pedidos[0]!.id, dataDoOutroDia);

    await abrirIndicadores(page);
    const mesInicial = await tabela(page, [
      { cidade: doDia.cidade, uf: "SC" },
      { cidade: doMes.cidade, uf: "PR" },
    ]);
    const linhaMesHoje = achar(mesInicial.linhas, doDia.cidade, "SC");
    const linhaMesOutro = achar(mesInicial.linhas, doMes.cidade, "PR");
    expect(numero(linhaMesHoje.pedidos!)).toBe(1);
    expect(numero(linhaMesHoje.valor!)).toBe(100);
    expect(numero(linhaMesHoje.faturado!)).toBe(100);
    expect(numero(linhaMesHoje.recebido!)).toBe(100);
    expect(numero(linhaMesOutro.pedidos!)).toBe(1);
    expect(numero(linhaMesOutro.valor!)).toBe(200);

    const ordemDoMes = mesInicial.linhas.map((l) => l.cidade);

    await mesInicial.widget.getByRole("tab", { name: "Hoje", exact: true }).click();
    await expect(mesInicial.widget.getByRole("tab", { name: "Hoje", exact: true })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    const diaTabela = await tabela(page, [{ cidade: doDia.cidade, uf: "SC" }]);
    const linhaDia = achar(diaTabela.linhas, doDia.cidade, "SC");
    expect(numero(linhaDia.pedidos!), "Hoje: pedidos").toBe(1);
    expect(numero(linhaDia.valor!), "Hoje: valor").toBe(100);
    expect(numero(linhaDia.faturado!), "Hoje: faturado").toBe(100);
    expect(numero(linhaDia.recebido!), "Hoje: recebido").toBe(100);

    // O pedido do outro dia não entra no Hoje — a linha pode aparecer zerada ou
    // não aparecer; o que não pode é somar 1 pedido.
    const outroNoDia = diaTabela.linhas.find((l) => (l.cidade ?? "").includes(doMes.cidade));
    if (outroNoDia) expect(numero(outroNoDia.pedidos!) ?? 0).toBe(0);

    const rodapeDia = diaTabela.linhas.find((l) => /^total$/i.test((l.cidade ?? "").trim()));
    expect(rodapeDia).toBeTruthy();
    // A organização do e2e acumula pedidos de outras specs no mesmo dia; o
    // contrato do rodapé é fechar com as linhas visíveis, não um número fixo.
    const corpoDia = diaTabela.linhas.filter((l) => !/^total$/i.test((l.cidade ?? "").trim()));
    const somaDia = (coluna: string) =>
      Math.round(corpoDia.reduce((s, l) => s + (numero(l[coluna] ?? "") ?? 0), 0) * 100) / 100;
    for (const coluna of ["pedidos", "valor", "faturado", "recebido"]) {
      expect(numero(rodapeDia![coluna] ?? ""), `rodapé do dia ${coluna}`).toBe(somaDia(coluna));
    }

    // Voltar para Mês restaura o mesmo conjunto e a mesma ordem.
    await diaTabela.widget.getByRole("tab", { name: "Mês", exact: true }).click();
    await expect(diaTabela.widget.getByRole("tab", { name: "Mês", exact: true })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    const mesFinal = await tabela(page, [
      { cidade: doDia.cidade, uf: "SC" },
      { cidade: doMes.cidade, uf: "PR" },
    ]);
    expect(mesFinal.linhas.map((l) => l.cidade)).toEqual(ordemDoMes);
  });

  test("ordem padrão: Pedidos DESC com desempate pelo valor, e colunas com aria-sort", async ({
    page,
  }) => {
    const carimbo = Date.now();
    // Mês próprio do caso: a organização do e2e acumula pedidos de outras specs
    // e o PostgREST local corta a leitura em 1.000 linhas. Num mês só com esta
    // massa, a ordem é medida sem depender do que os outros testes deixaram.
    const mesDoCaso = "2099-03";
    const dataDoCaso = `${mesDoCaso}-05T12:00:00.000Z`;
    await loginComoAdmin(page, lerCreds());
    const produtoId = await semearProdutoDoCenario(page, carimbo);
    // Três cidades com contagem diferente e duas com a MESMA contagem: a de
    // maior valor tem de vir primeiro no empate.
    const muitos = await semearCidade(page, produtoId, {
      cidade: `Ordem Muitos ${carimbo}`,
      uf: "SC",
      valores: [10000, 10000, 10000],
    });
    const meio = await semearCidade(page, produtoId, {
      cidade: `Ordem Meio ${carimbo}`,
      uf: "PR",
      valores: [10000, 10000],
    });
    const caro = await semearCidade(page, produtoId, {
      cidade: `Ordem Caro ${carimbo}`,
      uf: "SP",
      valores: [50000],
    });
    const barato = await semearCidade(page, produtoId, {
      cidade: `Ordem Barato ${carimbo}`,
      uf: "RS",
      valores: [10000],
    });
    for (const cidade of [muitos, meio, caro, barato]) {
      for (const pedido of cidade.pedidos) await moverPedidoParaData(pedido.id, dataDoCaso);
    }

    await abrirIndicadores(page, mesDoCaso);
    const alvos = [
      { cidade: muitos.cidade, uf: "SC" },
      { cidade: meio.cidade, uf: "PR" },
      { cidade: caro.cidade, uf: "SP" },
      { cidade: barato.cidade, uf: "RS" },
    ];
    const { linhas, widget } = await tabela(page, alvos);

    const cabecalhoPedidos = widget.getByRole("columnheader", { name: /^pedidos$/i });
    await expect(
      cabecalhoPedidos,
      "a tabela abre ordenada por Pedidos, e o leitor de tela precisa saber",
    ).toHaveAttribute("aria-sort", "descending");
    const resumoDaOrdem = widget.locator("p").filter({ hasText: /Ordenado por/i });
    await expect(resumoDaOrdem).toContainText(/Pedidos/i);

    const posicoes = alvos.map((a) => linhas.findIndex((l) => casa(l, a.cidade, a.uf)));
    expect(posicoes.every((p) => p >= 0), "as quatro cidades semeadas precisam estar visíveis").toBe(
      true,
    );
    // 3 pedidos > 2 pedidos > empate de 1 pedido, que o valor desempata.
    expect(posicoes[0], "muitos pedidos primeiro").toBeLessThan(posicoes[1]!);
    expect(posicoes[1], "depois os de dois pedidos").toBeLessThan(posicoes[2]!);
    expect(posicoes[2], "no empate de 1 pedido, o de maior valor vem antes").toBeLessThan(
      posicoes[3]!,
    );

    // As demais colunas continuam clicáveis e anunciam a direção.
    const cabecalhoFaturado = widget.getByRole("columnheader", { name: /^faturado$/i });
    await cabecalhoFaturado.getByRole("button").click();
    await expect(cabecalhoFaturado).toHaveAttribute("aria-sort", "descending");
    await expect(cabecalhoPedidos).toHaveAttribute("aria-sort", "none");
    await cabecalhoFaturado.getByRole("button").click();
    await expect(cabecalhoFaturado).toHaveAttribute("aria-sort", "ascending");

    const captura = test.info().outputPath("pedidos-por-cidade-ordem-1440.png");
    await page.screenshot({ path: captura });
    await test.info().attach("pedidos-por-cidade-ordem-1440", {
      path: captura,
      contentType: "image/png",
    });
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
    const { linhas, widget } = await tabela(page, [
      { cidade: a.cidade, uf: "SC" },
      { cidade: b.cidade, uf: "PR" },
      { cidade: "Sem cidade", uf: null },
    ]);
    const linhaA = achar(linhas, a.cidade, "SC");
    await widget.getByRole("row").filter({ hasText: linhaA.cidade }).click();
    await expect(page).toHaveURL(new RegExp(`cidade=${encodeURIComponent(a.cidade)}`), { timeout: 15_000 });
    await expect(page.getByText(`Cliente ${a.cidade} SC`, { exact: false })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText(`Cliente ${b.cidade} PR`, { exact: false })).toHaveCount(0);

    await abrirIndicadores(page);
    const { linhas: linhas2, widget: widget2 } = await tabela(page, [
      { cidade: a.cidade, uf: "SC" },
      { cidade: "Sem cidade", uf: null },
    ]);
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
    const { linhas, widget } = await tabela(page, [{ cidade: cidade.cidade, uf: "SC" }]);
    const linha = achar(linhas, cidade.cidade, "SC");
    const row = widget.getByRole("row").filter({ hasText: linha.cidade });
    await expect(row).toHaveAccessibleName(new RegExp(cidade.cidade));

    await row.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`cidade=${encodeURIComponent(cidade.cidade)}`), { timeout: 15_000 });

    await abrirIndicadores(page);
    const { linhas: linhas2, widget: widget2 } = await tabela(page, [
      { cidade: cidade.cidade, uf: "SC" },
    ]);
    const linha2 = achar(linhas2, cidade.cidade, "SC");
    const row2 = widget2.getByRole("row").filter({ hasText: linha2.cidade });
    await row2.focus();
    await page.keyboard.press("Space");
    await expect(page).toHaveURL(new RegExp(`cidade=${encodeURIComponent(cidade.cidade)}`), { timeout: 15_000 });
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
    const hoje = widget.getByRole("tab", { name: "Hoje", exact: true });
    await expect(hoje, "o período não pode sumir no 390").toBeVisible();
    await hoje.click();
    await expect(hoje).toHaveAttribute("aria-selected", "true");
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
    const { linhas } = await tabela(page, [
      { cidade: comTitulo.cidade, uf: "SC" },
      { cidade: semTitulo.cidade, uf: "PR" },
    ]);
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
    const { linhas } = await tabela(page, [
      { cidade, uf: "SC" },
      { cidade, uf: "PR" },
      { cidade, uf: null },
    ]);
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

  test("UF corrigida: Irati só com PR aparece uma vez e sem a marca de divergência", async ({
    page,
  }) => {
    const carimbo = Date.now();
    await loginComoAdmin(page, lerCreds());
    const produtoId = await semearProdutoDoCenario(page, carimbo);
    const cidade = `Irati Corrigida ${carimbo}`;
    const primeiro = await semearCidade(page, produtoId, {
      cidade,
      uf: "PR",
      valores: [10000],
    });
    const segundo = await semearCidade(page, produtoId, {
      cidade,
      uf: "PR",
      valores: [20000, 30000],
    });

    await abrirIndicadores(page);
    const { linhas } = await tabela(page, [{ cidade, uf: "PR" }]);
    const daCidade = linhas.filter((l) => (l.cidade ?? "").includes(cidade));
    expect(
      daCidade,
      `Irati corrigida deveria ser UMA linha: ${JSON.stringify(linhas)}`,
    ).toHaveLength(1);
    expect(numero(daCidade[0]!.pedidos!)).toBe(primeiro.pedidos.length + segundo.pedidos.length);
    expect(numero(daCidade[0]!.valor!)).toBe(
      [...primeiro.pedidos, ...segundo.pedidos].reduce((s, p) => s + p.totalCents, 0) / 100,
    );
    expect(JSON.stringify(daCidade[0])).not.toContain("UF divergente");
  });

  test("UF: clicar Irati-PR abre só os clientes dela, com a UF no filtro", async ({ page }) => {
    const carimbo = Date.now();
    await loginComoAdmin(page, lerCreds());
    const produtoId = await semearProdutoDoCenario(page, carimbo);
    const cidade = `Irati Clique ${carimbo}`;
    await semearCidade(page, produtoId, { cidade, uf: "SC", valores: [10000] });
    await semearCidade(page, produtoId, { cidade, uf: "PR", valores: [20000] });

    await abrirIndicadores(page);
    const { linhas, widget } = await tabela(page, [{ cidade, uf: "PR" }]);
    const linhaPr = achar(linhas, cidade, "PR");
    await widget
      .getByRole("row")
      .filter({ hasText: linhaPr.cidade })
      .filter({ hasText: "PR" })
      .click();
    // UF divergente leva à lista de CLIENTES daquela cidade/UF para corrigir o
    // cadastro; a linha comum vai para /app/pedidos. O que se prova aqui é que
    // a linha abre a lista filtrada e não mistura a outra UF.
    await expect(page).toHaveURL(/\/app\/contacts\?/, { timeout: 15_000 });
    await expect(page).toHaveURL(new RegExp(`cidade=${encodeURIComponent(cidade)}`), {
      timeout: 15_000,
    });
    await expect(page).toHaveURL(/uf=PR/, { timeout: 15_000 });
    await expect(page.getByText(`Cliente ${cidade} PR`, { exact: false })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText(`Cliente ${cidade} SC`, { exact: false })).toHaveCount(0);
  });
});
