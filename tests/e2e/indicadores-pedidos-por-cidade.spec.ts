import { expect, test, type Locator, type Page } from "@playwright/test";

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
    (linha.uf ?? "").toUpperCase() === uf || new RegExp(`\\b${uf}\\b`).test(linha.cidade ?? "")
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
    const row = rows.nth(i);
    const celulas = (await row.locator("td").allInnerTexts()).map((c) => c.trim());
    if (celulas.length === 0) continue;
    // Os atributos da linha são a identidade estável: o texto da coluna Cidade
    // carrega as marcas ("UF divergente..."), e o rótulo pode ser outra
    // variante da mesma cidade. `data-testid` traz a chave (IBGE) que o
    // agrupamento usa de verdade.
    const linha: Linha = {
      __testid: (await row.getAttribute("data-testid")) ?? "",
      __cidade: (await row.getAttribute("data-cidade")) ?? "",
      __uf: (await row.getAttribute("data-uf")) ?? "",
      __homonimo: (await row.getAttribute("data-homonimo")) ?? "",
      __revisar: (await row.getAttribute("data-revisar")) ?? "",
    };
    cabecalhos.forEach((chave, j) => {
      linha[chave] = celulas[j] ?? "";
    });
    linhas.push(linha);
  }
  return { linhas, widget };
}

function normalizar(v: string): string {
  return v
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function casaExata(linha: Linha, cidade: string, uf?: string | null): boolean {
  if (normalizar(linha.__cidade ?? "") !== normalizar(cidade)) return false;
  if (uf === undefined) return true;
  const bruta = (linha.__uf ?? "").toUpperCase();
  return uf === null ? bruta === "" : bruta === uf;
}

function acharExata(linhas: Linha[], cidade: string, uf?: string | null): Linha {
  const achada = linhas.find((l) => casaExata(l, cidade, uf));
  expect(
    achada,
    `linha exata de ${cidade}${uf ? `/${uf}` : ""} não apareceu: ${JSON.stringify(linhas)}`,
  ).toBeTruthy();
  return achada!;
}

/**
 * Linha da tabela pela identidade estável (`data-testid` derivado da chave),
 * não pelo `innerText` da célula Cidade: desde o selo `revisar` essa célula
 * carrega badge e link, e o texto vem com quebras de linha que não servem de
 * filtro para `hasText`.
 */
function linhaDaTabela(widget: Locator, linha: Linha): Locator {
  expect(linha.__testid, "linha sem data-testid de identidade").toBeTruthy();
  return widget.locator(`tbody tr[data-testid=${JSON.stringify(linha.__testid)}]`);
}

function acharChave(linhas: Linha[], chave: string): Linha {
  const testid = `cidade-${chave}`;
  const achada = linhas.find((l) => l.__testid === testid);
  expect(achada, `linha de chave ${chave} não apareceu: ${JSON.stringify(linhas)}`).toBeTruthy();
  return achada!;
}

function pedidosDaChave(linhas: Linha[], chave: string): number {
  const testid = `cidade-${chave}`;
  const linha = linhas.find((l) => l.__testid === testid);
  return linha ? (numero(linha.pedidos ?? "") ?? 0) : 0;
}

function divergentesDaChave(linhas: Linha[], chave: string): number {
  const testid = `cidade-${chave}`;
  const linha = linhas.find((l) => l.__testid === testid);
  const m = (linha?.cidade ?? "").match(/UF divergente no cadastro \((\d+)\)/);
  return m?.[1] ? Number(m[1]) : 0;
}

/**
 * A tabela abre em Top 10 por faturamento. A base do e2e é reutilizada e pode
 * ter 10+ cidades faturadas; a cidade semeada pode estar fora da primeira
 * página. Só aí — quando um alvo do caso não está visível — clica "Ver todas".
 * A base limpa continua sem o clique, e o Top 10 não é contornado à toa.
 */
async function tabelaCom(
  page: Page,
  temTudo: (linhas: Linha[]) => boolean,
): Promise<{ linhas: Linha[]; widget: ReturnType<Page["getByTestId"]> }> {
  const inicial = await lerTabela(page);
  if (temTudo(inicial.linhas)) return inicial;

  const verTodas = inicial.widget.getByRole("button", { name: /^Ver todas/i });
  if ((await verTodas.count()) === 0 || !(await verTodas.isVisible())) return inicial;

  await verTodas.click();
  await expect(
    inicial.widget.getByRole("button", { name: /Mostrar as 10 maiores/i }),
    "Ver todas não expandiu a tabela",
  ).toBeVisible({ timeout: 10_000 });
  return lerTabela(page);
}

async function tabela(
  page: Page,
  alvos: Alvo[] = [],
): Promise<{ linhas: Linha[]; widget: ReturnType<Page["getByTestId"]> }> {
  if (alvos.length === 0) return lerTabela(page);
  return tabelaCom(page, (linhas) =>
    alvos.every((a) => linhas.some((l) => casa(l, a.cidade, a.uf))),
  );
}

/**
 * Como `tabela`, mas casa pela CHAVE do agrupamento (`ibge:<código>`), não
 * pelo texto. Um homônimo real tem duas chaves distintas; procurar por
 * "Irati/SC" no texto poderia achar a linha sintética de outra spec.
 */
async function tabelaPorChaves(
  page: Page,
  chaves: string[],
): Promise<{ linhas: Linha[]; widget: ReturnType<Page["getByTestId"]> }> {
  return tabelaCom(page, (linhas) =>
    chaves.every((chave) => linhas.some((l) => l.__testid === `cidade-${chave}`)),
  );
}

async function tabelaPorCidade(
  page: Page,
  cidade: string,
  uf?: string | null,
): Promise<{ linhas: Linha[]; widget: ReturnType<Page["getByTestId"]> }> {
  return tabelaCom(page, (linhas) => linhas.some((l) => casaExata(l, cidade, uf)));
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

    for (const linha of linhas.filter((l) => !/^total$/i.test((l.cidade ?? "").trim()))) {
      expect((linha.uf ?? "").trim(), `UF visível em ${linha.cidade}`).not.toBe("");
    }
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
    // "Hoje" no app é America/Sao_Paulo, não o relógio UTC do runner: entre
    // 00:00Z e 03:00Z o UTC já está no dia seguinte enquanto o app ainda trata
    // o dia anterior como Hoje (flake pré-existente que também quebra a main).
    // Deriva a data de Hoje no fuso do app para o pedido do outro dia nunca
    // cair em Hoje.
    const ymd = new Intl.DateTimeFormat("sv-SE", {
      timeZone: "America/Sao_Paulo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    const dia = Number(ymd.slice(8, 10));
    // Sempre um dia DIFERENTE de hoje e dentro do mês corrente. Se hoje é dia
    // 1, usa o 2; senão usa o 1. O pedido do outro dia entra no Mês e não em Hoje.
    const outroDia = dia === 1 ? 2 : 1;
    const mes = ymd.slice(0, 7);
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
    expect(
      posicoes.every((p) => p >= 0),
      "as quatro cidades semeadas precisam estar visíveis",
    ).toBe(true);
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
    await linhaDaTabela(widget, linhaA).click();
    await expect(page).toHaveURL(new RegExp(`cidade=${encodeURIComponent(a.cidade)}`), {
      timeout: 15_000,
    });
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
    await linhaDaTabela(widget2, semCidade).click();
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
    const row = linhaDaTabela(widget, linha);
    await expect(row).toHaveAccessibleName(new RegExp(cidade.cidade));

    await row.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`cidade=${encodeURIComponent(cidade.cidade)}`), {
      timeout: 15_000,
    });

    await abrirIndicadores(page);
    const { linhas: linhas2, widget: widget2 } = await tabela(page, [
      { cidade: cidade.cidade, uf: "SC" },
    ]);
    const linha2 = achar(linhas2, cidade.cidade, "SC");
    const row2 = linhaDaTabela(widget2, linha2);
    await row2.focus();
    await page.keyboard.press("Space");
    await expect(page).toHaveURL(new RegExp(`cidade=${encodeURIComponent(cidade.cidade)}`), {
      timeout: 15_000,
    });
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
    for (const nome of ["Cidade", "UF", "Pedidos", "Recebido"]) {
      await expect(
        widget.getByRole("columnheader", { name: new RegExp(`^${nome}$`, "i") }),
      ).toBeVisible();
    }
    const linhaMobile = widget.locator("tbody tr").filter({ hasText: `Mobile ${carimbo}` });
    const celulaUf = linhaMobile.locator('[data-testid$="-uf"]');
    await expect(celulaUf, "UF da linha visível no 390").toBeVisible();
    await expect(celulaUf).toHaveText("SC");
    const caixaUf = await celulaUf.boundingBox();
    expect(caixaUf, "caixa da UF no 390").toBeTruthy();
    expect((caixaUf?.x ?? 0) + (caixaUf?.width ?? 0)).toBeLessThanOrEqual(390);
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

  test("UF: Irati/SC e Irati/PR são duas linhas do IBGE, com UF visível e municípios diferentes", async ({
    page,
  }) => {
    const carimbo = Date.now();
    // Homônimo REAL: Irati existe no PR (4110706) e em SC (4207858). A chave
    // por código mantém as duas linhas; o código não escolhe a UF.
    const chaveSc = "ibge-4207858";
    const chavePr = "ibge-4110706";
    await loginComoAdmin(page, lerCreds());
    const produtoId = await semearProdutoDoCenario(page, carimbo);
    await abrirIndicadores(page);
    // A organização do e2e acumula pedidos de outras execuções: mede o
    // acumulado antes e prova por DELTA, nunca por número absoluto.
    const antes = (await tabelaPorChaves(page, [chaveSc, chavePr])).linhas;
    const antesSc = pedidosDaChave(antes, chaveSc);
    const antesPr = pedidosDaChave(antes, chavePr);

    const sc = await semearCidade(page, produtoId, { cidade: "Irati", uf: "SC", valores: [10000] });
    const pr = await semearCidade(page, produtoId, {
      cidade: "Irati",
      uf: "PR",
      valores: [20000, 30000],
    });

    await abrirIndicadores(page);
    const { linhas } = await tabelaPorChaves(page, [chaveSc, chavePr]);
    const linhaSc = acharChave(linhas, chaveSc);
    const linhaPr = acharChave(linhas, chavePr);

    expect(linhaSc.__uf).toBe("SC");
    expect(linhaPr.__uf).toBe("PR");
    expect(linhaSc.uf).toBe("SC");
    expect(linhaPr.uf).toBe("PR");
    // Cada linha recebeu só os seus pedidos; a linha de SC não somou a de PR.
    expect(pedidosDaChave(linhas, chaveSc) - antesSc).toBe(sc.pedidos.length);
    expect(pedidosDaChave(linhas, chavePr) - antesPr).toBe(pr.pedidos.length);
    // Homônimo é cadastro legítimo: duas linhas, cada uma com sua UF e a
    // indicação de que são municípios diferentes, sem selo de revisão.
    for (const linha of [linhaSc, linhaPr]) {
      expect(linha.__homonimo, "homônimo legítimo").toBe("true");
      expect(linha.cidade).toContain("municípios diferentes");
      expect(linha.__revisar).toBe("");
      expect(linha.cidade).not.toContain("UF divergente");
      expect(linha.cidade).not.toContain("revisar");
    }
  });

  test("UF: Palmeira/PR e Palmeira/SC são duas linhas de homônimos, com UF visível e municípios diferentes", async ({
    page,
  }) => {
    const carimbo = Date.now();
    // Palmeira existe no PR (4117701) e em SC (4212056): homônimos reais.
    const chaveSc = "ibge-4212056";
    const chavePr = "ibge-4117701";
    await loginComoAdmin(page, lerCreds());
    const produtoId = await semearProdutoDoCenario(page, carimbo);
    await abrirIndicadores(page);
    const antes = (await tabelaPorChaves(page, [chaveSc, chavePr])).linhas;
    const antesSc = pedidosDaChave(antes, chaveSc);
    const antesPr = pedidosDaChave(antes, chavePr);

    const sc = await semearCidade(page, produtoId, {
      cidade: "Palmeira",
      uf: "SC",
      valores: [10000],
    });
    const pr = await semearCidade(page, produtoId, {
      cidade: "Palmeira",
      uf: "PR",
      valores: [20000, 30000],
    });

    await abrirIndicadores(page);
    const { linhas } = await tabelaPorChaves(page, [chaveSc, chavePr]);
    const linhaSc = acharChave(linhas, chaveSc);
    const linhaPr = acharChave(linhas, chavePr);

    expect(linhaSc.__uf).toBe("SC");
    expect(linhaPr.__uf).toBe("PR");
    expect(linhaSc.uf).toBe("SC");
    expect(linhaPr.uf).toBe("PR");
    expect(pedidosDaChave(linhas, chaveSc) - antesSc).toBe(sc.pedidos.length);
    expect(pedidosDaChave(linhas, chavePr) - antesPr).toBe(pr.pedidos.length);
    for (const linha of [linhaSc, linhaPr]) {
      expect(linha.__homonimo, "homônimo legítimo").toBe("true");
      expect(linha.cidade).toContain("municípios diferentes");
      expect(linha.__revisar).toBe("");
      expect(linha.cidade).not.toContain("UF divergente");
      expect(linha.cidade).not.toContain("revisar");
    }
  });

  test("UF errada: Imbituva/SC funde na linha PR, conta os divergentes e abre só os contatos errados", async ({
    page,
  }) => {
    const carimbo = Date.now();
    // Imbituva só existe no PR (4110102): a UF "SC" do cadastro é erro, não
    // homônimo. Os contatos SC entram na linha PR e viram a lista a corrigir.
    const chave = "ibge-4110102";
    await loginComoAdmin(page, lerCreds());
    const produtoId = await semearProdutoDoCenario(page, carimbo);
    await abrirIndicadores(page);
    const antes = (await tabelaPorChaves(page, [chave])).linhas;
    const antesPedidos = pedidosDaChave(antes, chave);
    const antesDivergentes = divergentesDaChave(antes, chave);

    // Duas GRAFIAS erradas da mesma cidade: o link tem de levar as duas, não
    // só a variante mais comum.
    const errado = await semearCidade(page, produtoId, {
      cidade: "Imbituva",
      uf: "SC",
      valores: [10000],
    });
    const erradoOutraGrafia = await semearCidade(page, produtoId, {
      cidade: "IMBITUVA",
      uf: "SC",
      valores: [10000],
    });
    const certo = await semearCidade(page, produtoId, {
      cidade: "Imbituva",
      uf: "PR",
      valores: [20000],
    });

    await abrirIndicadores(page);
    const { linhas, widget } = await tabelaPorChaves(page, [chave]);
    // UMA linha só: a UF errada não vira linha própria.
    const daCidade = linhas.filter((l) => normalizar(l.__cidade ?? "") === "imbituva");
    expect(daCidade, `Imbituva deveria ser UMA linha: ${JSON.stringify(linhas)}`).toHaveLength(1);

    const linha = acharChave(linhas, chave);
    expect(linha.__uf).toBe("PR");
    expect(pedidosDaChave(linhas, chave) - antesPedidos).toBe(
      errado.pedidos.length + erradoOutraGrafia.pedidos.length + certo.pedidos.length,
    );
    // A contagem de divergentes cresce só pelos contatos SC (o PR está certo).
    expect(divergentesDaChave(linhas, chave) - antesDivergentes).toBe(2);
    expect(linha.cidade).toContain("UF divergente no cadastro");

    await widget.getByTestId(`cidade-${chave}`).click();
    await expect(page).toHaveURL(/\/app\/contacts\?/, { timeout: 15_000 });
    const url = new URL(page.url());
    const cidadesDoLink = url.searchParams.getAll("cidade");
    expect(cidadesDoLink).toEqual(expect.arrayContaining(["Imbituva", "IMBITUVA"]));
    // O bug do link antigo: `uf=PR` + `uf_divergente_de=PR` ANDados davam zero.
    expect(url.searchParams.get("uf")).toBeNull();
    expect(url.searchParams.get("uf_divergente_de")).toBe("PR");
    // O filtro é o da LINHA DIVERGENTE: aparecem os cadastros SC (as duas
    // grafias), não o PR.
    // `exact` separa as duas grafias: sem ele o casamento é case-insensitive e
    // "Cliente Imbituva SC" também casa com "Cliente IMBITUVA SC".
    await expect(page.getByText("Cliente Imbituva SC", { exact: true }).first()).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText("Cliente IMBITUVA SC", { exact: true }).first()).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText("Cliente Imbituva PR", { exact: true })).toHaveCount(0);
  });

  test("nome desconhecido: selo revisar e link aos contatos, não de UF", async ({ page }) => {
    const carimbo = Date.now();
    const cidade = `Irati QA ${carimbo}`;
    await loginComoAdmin(page, lerCreds());
    const produtoId = await semearProdutoDoCenario(page, carimbo);
    await abrirIndicadores(page);
    const antes = (await tabelaPorCidade(page, cidade, "SC")).linhas;
    const linhaAntes = antes.find((l) => casaExata(l, cidade, "SC"));
    const pedidosAntes = linhaAntes ? (numero(linhaAntes.pedidos ?? "") ?? 0) : 0;

    const semeado = await semearCidade(page, produtoId, {
      cidade,
      uf: "SC",
      valores: [10000],
    });

    await abrirIndicadores(page);
    const { linhas, widget } = await tabelaPorCidade(page, cidade, "SC");
    const linha = acharExata(linhas, cidade, "SC");
    // Nome inventado não resolve no IBGE: recebe o selo `revisar` e o link
    // para os contatos da linha, e não entra na conta de UF errada.
    expect(linha.__revisar).toBe("true");
    expect(linha.__homonimo).toBe("");
    expect(linha.uf).toBe("SC");
    expect(linha.cidade).toContain("revisar");
    expect(linha.cidade).toContain("revisar clientes");
    expect(linha.cidade).not.toContain("UF divergente");
    const link = widget.getByTestId(`${linha.__testid}-revisar-link`);
    await expect(link, "link de revisão da linha").toBeVisible();
    const href = new URL((await link.getAttribute("href"))!, "http://localhost");
    expect(href.pathname).toBe("/app/contacts");
    expect(href.searchParams.getAll("cidade")).toEqual([cidade]);
    expect(href.searchParams.get("uf")).toBe("SC");
    expect((numero(linha.pedidos ?? "") ?? 0) - pedidosAntes).toBe(semeado.pedidos.length);
  });

  test("revisar: RIO NEGRO/SC mostra selo revisar, UF visível e abre contatos filtrados", async ({
    page,
  }) => {
    const carimbo = Date.now();
    await loginComoAdmin(page, lerCreds());
    const produtoId = await semearProdutoDoCenario(page, carimbo);
    await semearCidade(page, produtoId, { cidade: "RIO NEGRO", uf: "SC", valores: [10000] });

    await abrirIndicadores(page);
    const { linhas, widget } = await tabelaPorCidade(page, "RIO NEGRO", "SC");
    const linha = acharExata(linhas, "RIO NEGRO", "SC");
    expect(linha.__revisar).toBe("true");
    expect(linha.__homonimo).toBe("");
    expect(linha.uf).toBe("SC");
    expect(linha.cidade).toContain("revisar");
    expect(linha.cidade).not.toContain("UF divergente");

    const link = widget.getByTestId(`${linha.__testid}-revisar-link`);
    await expect(link).toBeVisible();
    const href = new URL((await link.getAttribute("href"))!, "http://localhost");
    expect(href.pathname).toBe("/app/contacts");
    expect(href.searchParams.getAll("cidade")).toEqual(["RIO NEGRO"]);
    expect(href.searchParams.get("uf")).toBe("SC");

    await link.click();
    await expect(page).toHaveURL(/\/app\/contacts\?/, { timeout: 20_000 });
    const url = new URL(page.url());
    expect(url.searchParams.getAll("cidade")).toEqual(["RIO NEGRO"]);
    expect(url.searchParams.get("uf")).toBe("SC");
    await expect(page.getByText("Cliente RIO NEGRO SC", { exact: true }).first()).toBeVisible({
      timeout: 30_000,
    });
  });

  test("cidade de UF única: Rio Azul/PR aparece uma vez, soma e não pede revisão", async ({
    page,
  }) => {
    const carimbo = Date.now();
    // Rio Azul só existe no PR (4122008). Com a UF certa, as duas entradas
    // somam numa linha comum, sem marca de divergência nem de grafia.
    const chave = "ibge-4122008";
    await loginComoAdmin(page, lerCreds());
    const produtoId = await semearProdutoDoCenario(page, carimbo);
    await abrirIndicadores(page);
    const antes = (await tabelaPorChaves(page, [chave])).linhas;
    const antesPedidos = pedidosDaChave(antes, chave);

    const primeiro = await semearCidade(page, produtoId, {
      cidade: "Rio Azul",
      uf: "PR",
      valores: [10000],
    });
    const segundo = await semearCidade(page, produtoId, {
      cidade: "Rio Azul",
      uf: "PR",
      valores: [20000, 30000],
    });

    await abrirIndicadores(page);
    const { linhas } = await tabelaPorChaves(page, [chave]);
    const daCidade = linhas.filter((l) => normalizar(l.__cidade ?? "") === "rio azul");
    expect(daCidade, `Rio Azul deveria ser UMA linha: ${JSON.stringify(linhas)}`).toHaveLength(1);
    const linha = acharChave(linhas, chave);
    expect(linha.__uf).toBe("PR");
    // Soma por DELTA: a base do e2e acumula pedidos de outras execuções.
    expect(pedidosDaChave(linhas, chave) - antesPedidos).toBe(
      primeiro.pedidos.length + segundo.pedidos.length,
    );
    expect(linha.uf).toBe("PR");
    expect(linha.__homonimo).toBe("");
    expect(linha.__revisar).toBe("");
    expect(linha.cidade).not.toContain("UF divergente");
    expect(linha.cidade).not.toContain("revisar");
  });

  test("linha comum: clicar Irati/PR abre os pedidos dela, filtrado pela UF", async ({ page }) => {
    const carimbo = Date.now();
    // Homônimo NÃO é cadastro errado: a linha é comum e o clique vai para
    // /app/pedidos (não para a revisão de contatos).
    const chavePr = "ibge-4110706";
    await loginComoAdmin(page, lerCreds());
    const produtoId = await semearProdutoDoCenario(page, carimbo);
    await semearCidade(page, produtoId, { cidade: "Irati", uf: "SC", valores: [10000] });
    await semearCidade(page, produtoId, { cidade: "Irati", uf: "PR", valores: [20000] });

    await abrirIndicadores(page);
    const { widget } = await tabelaPorChaves(page, [chavePr]);
    await widget.getByTestId(`cidade-${chavePr}`).click();
    await expect(page).toHaveURL(/\/app\/pedidos\?/, { timeout: 15_000 });
    await expect(page).toHaveURL(new RegExp("cidade=Irati"), { timeout: 15_000 });
    await expect(page).toHaveURL(/uf=PR/, { timeout: 15_000 });
    // A lista abre só os pedidos da UF clicada; o cadastro SC não se mistura.
    await expect(page.getByText("Cliente Irati PR", { exact: false }).first()).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText("Cliente Irati SC", { exact: false })).toHaveCount(0);
  });
});
