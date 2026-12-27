import AxeBuilder from "@axe-core/playwright";
import { createClient } from "@supabase/supabase-js";
import { expect, test, type Locator, type Page } from "@playwright/test";
import * as fs from "node:fs";
import * as path from "node:path";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";
import { execNpx } from "./utils/npx";

/**
 * P3-Fase 0 — estados, acessibilidade e evidência real no head.
 *
 * Capturas e medições vão para `test-results/p3-fase0-evidencias/` (artefato
 * `playwright-report`/`test-results` do workflow e2e). Cada PNG é screenshot
 * real do build de produção do head; nenhuma imagem é montada.
 */
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const AMOSTRA = "Dados de exemplo: esta tela não mostra cargas reais.";
const ATRIBUICAO =
  "Derivado de Fleetbase/Fleet-Ops (copyright Fleetbase Pte Ltd. e autores), sob AGPL-3.0-or-later; não afiliado nem endossado pela Fleetbase.";
const TEXTO_ERRO_5XX = "Não foi possível carregar as cargas agora. Tente novamente em instantes.";
const TEXTO_ERRO_REDE =
  "Não foi possível conectar ao serviço. Verifique sua conexão e tente novamente.";

const EVIDENCIA = path.join(process.cwd(), "test-results", "p3-fase0-evidencias");
for (const pasta of ["capturas", "axe", "medicoes", "html"]) {
  fs.mkdirSync(path.join(EVIDENCIA, pasta), { recursive: true });
}

type Viewport = {
  readonly nome: string;
  readonly width: number;
  readonly height: number;
  readonly mobile: boolean;
};

const VIEWPORTS: readonly Viewport[] = [
  { nome: "1440x900", width: 1440, height: 900, mobile: false },
  { nome: "1280x800", width: 1280, height: 800, mobile: false },
  { nome: "390x844", width: 390, height: 844, mobile: true },
  { nome: "320x700", width: 320, height: 700, mobile: true },
];
const TEMAS = ["claro", "escuro"] as const;
type Tema = (typeof TEMAS)[number];

type Medicoes = {
  capturas: string[];
  axe: string[];
  overflow: Array<Record<string, unknown>>;
  alvos: Array<Record<string, unknown>>;
  reflow: Array<Record<string, unknown>>;
  htmlInicial: Array<Record<string, unknown>>;
  doisTenants: Array<Record<string, unknown>>;
  preferencias: Array<Record<string, unknown>>;
  textoLongo: Array<Record<string, unknown>>;
  focoPino: Array<Record<string, unknown>>;
  zoomTexto: Array<Record<string, unknown>>;
  faixaSheet: Array<Record<string, unknown>>;
};

const ARQUIVO_MEDICOES = path.join(EVIDENCIA, "medicoes", "medicoes.json");
const MEDICOES: Medicoes = fs.existsSync(ARQUIVO_MEDICOES)
  ? (JSON.parse(fs.readFileSync(ARQUIVO_MEDICOES, "utf8")) as Medicoes)
  : {
      capturas: [],
      axe: [],
      overflow: [],
      alvos: [],
      reflow: [],
      htmlInicial: [],
      doisTenants: [],
      preferencias: [],
      textoLongo: [],
      focoPino: [],
      zoomTexto: [],
      faixaSheet: [],
    };
MEDICOES.textoLongo ??= [];
MEDICOES.focoPino ??= [];
MEDICOES.zoomTexto ??= [];
MEDICOES.faixaSheet ??= [];
const gravarMedicoes = () => {
  fs.mkdirSync(path.dirname(ARQUIVO_MEDICOES), { recursive: true });
  fs.writeFileSync(ARQUIVO_MEDICOES, JSON.stringify(MEDICOES, null, 2));
};

test.describe.configure({ timeout: 600_000 });

/**
 * Test-id sempre restrito ao que está VISÍVEL: o streaming SSR do Next pode
 * deixar um clone oculto transitório (`<div hidden id="S:...">`) com os mesmos
 * data-testid e disparar strict mode violation no CI.
 */
const porTestId = (page: Page, id: string) =>
  page.locator(`[data-testid="${id}"]:visible`).first();

async function aplicarTema(page: Page, tema: Tema): Promise<void> {
  const valor = tema === "claro" ? "light" : "dark";
  await page.evaluate((t) => {
    document.documentElement.setAttribute("data-theme", t);
    document.documentElement.style.colorScheme = t;
    try {
      window.localStorage.setItem("nexus-theme", t);
    } catch {
      // contexto sem storage (ex.: HTML inicial): o atributo basta para a captura
    }
  }, valor);
  await page.waitForTimeout(120);
}

async function capturar(
  page: Page,
  viewport: Viewport,
  tema: string,
  tela: string,
  estado: string,
  fullPage = false,
): Promise<void> {
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  const rel = `capturas/${viewport.nome}-${tema}-${tela}-${estado}.png`;
  await page.screenshot({ path: path.join(EVIDENCIA, rel), fullPage, animations: "disabled" });
  MEDICOES.capturas.push(rel);
  gravarMedicoes();
}

async function medirAxe(
  page: Page,
  viewport: Viewport,
  tema: string,
  contexto: string,
): Promise<void> {
  const resultado = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const rel = `axe/${viewport.nome}-${tema}-${contexto}.json`;
  fs.writeFileSync(
    path.join(EVIDENCIA, rel),
    JSON.stringify(
      {
        contexto,
        viewport: viewport.nome,
        tema,
        url: page.url(),
        tags: TAGS,
        violations: resultado.violations,
        incompletos: resultado.incomplete.map((item) => ({
          id: item.id,
          impact: item.impact ?? null,
          help: item.help,
          helpUrl: item.helpUrl,
          description: item.description,
          tags: item.tags,
          nodes: item.nodes.map((node) => ({
            html: node.html,
            target: node.target,
            failureSummary: node.failureSummary ?? null,
          })),
        })),
        contagens: {
          violations: resultado.violations.length,
          passes: resultado.passes.length,
          incomplete: resultado.incomplete.length,
          inapplicable: resultado.inapplicable.length,
        },
      },
      null,
      2,
    ),
  );
  MEDICOES.axe.push(rel);
  gravarMedicoes();
  expect(
    resultado.violations,
    `axe ${contexto} em ${viewport.nome}/${tema}: ${resultado.violations
      .map((v) => `${v.id}(${v.nodes.length})`)
      .join(", ")}`,
  ).toEqual([]);
}

type RegistroOverflow = {
  viewport: string;
  tema: string;
  contexto: string;
  overflow: boolean;
  docOverflow: boolean;
  mainOverflow: boolean;
  dialogOverflow: boolean;
  [chave: string]: unknown;
};

async function medirOverflow(
  page: Page,
  viewport: Viewport,
  tema: string,
  contexto: string,
): Promise<RegistroOverflow> {
  const medida = await page.evaluate(() => {
    const main = document.querySelector<HTMLElement>("#conteudo");
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    const rect = dialog?.getBoundingClientRect();
    const dialogOverflow = dialog
      ? dialog.scrollWidth > dialog.clientWidth + 1 ||
        (rect ? rect.right > window.innerWidth + 1 || rect.left < -1 : false)
      : false;
    const vw = window.innerWidth;
    const docOverflow = document.documentElement.scrollWidth > vw + 1;
    const mainOverflow = main ? main.scrollWidth > main.clientWidth + 1 : false;
    const culpados: string[] = [];
    if (docOverflow || mainOverflow || dialogOverflow) {
      const raiz = dialog ?? main ?? document.body;
      for (const el of raiz.querySelectorAll<HTMLElement>("*")) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        if (r.right > vw + 1 || el.scrollWidth > el.clientWidth + 1) {
          culpados.push(
            `${el.tagName.toLowerCase()}.${(el.className || "").toString().slice(0, 90)} ` +
              `r=${Math.round(r.right)} sw=${el.scrollWidth} cw=${el.clientWidth} ` +
              `texto=${(el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 50)}`,
          );
          if (culpados.length >= 12) break;
        }
      }
    }
    return {
      innerWidth: vw,
      innerHeight: window.innerHeight,
      docScrollWidth: document.documentElement.scrollWidth,
      bodyScrollWidth: document.body.scrollWidth,
      mainScrollWidth: main?.scrollWidth ?? null,
      mainClientWidth: main?.clientWidth ?? null,
      dialogScrollWidth: dialog?.scrollWidth ?? null,
      dialogClientWidth: dialog?.clientWidth ?? null,
      docOverflow,
      mainOverflow,
      dialogOverflow,
      overflow: docOverflow || mainOverflow || dialogOverflow,
      culpados,
    };
  });
  const registro: RegistroOverflow = { viewport: viewport.nome, tema, contexto, ...medida };
  MEDICOES.overflow.push(registro);
  gravarMedicoes();
  expect(
    registro.overflow,
    `overflow horizontal em ${contexto} (${viewport.nome}/${tema}): ${JSON.stringify(registro)}`,
  ).toBe(false);
  return registro;
}

type MedidaFaixaX = {
  encontrado: boolean;
  rotuloBotao?: string | null;
  sobrepoe?: boolean;
  textoVisivel?: boolean;
  textoDentro?: boolean;
  textoRola?: boolean;
  texto?: Record<string, number>;
  botao?: Record<string, number>;
  faixa?: Record<string, number>;
  sheet?: Record<string, number>;
};

/**
 * S-13 / R-DS-04 / R-DS-11: no sheet mobile o literal de exemplo não pode ser
 * coberto pelo X (inclusive com a faixa sticky fixada após rolar).
 */
async function medirFaixaVersusX(page: Page): Promise<MedidaFaixaX> {
  return page.evaluate(() => {
    const bordas = (el: Element): Record<string, number> => {
      const b = el.getBoundingClientRect();
      return {
        left: b.left,
        top: b.top,
        right: b.right,
        bottom: b.bottom,
        width: b.width,
        height: b.height,
      };
    };
    const sheet = document.querySelector<HTMLElement>('[data-testid="sheet-carga"]');
    const faixa = sheet?.querySelector<HTMLElement>('[data-testid="faixa-amostra-fase0"]');
    const texto = sheet?.querySelector<HTMLElement>('[data-testid="faixa-amostra-texto"]');
    const botao = sheet?.querySelector<HTMLElement>('button[aria-label="Fechar"]');
    if (!sheet || !faixa || !texto || !botao) return { encontrado: false };
    const rt = texto.getBoundingClientRect();
    const rb = botao.getBoundingClientRect();
    const rs = sheet.getBoundingClientRect();
    const sobrepoe = !(
      rt.right <= rb.left + 0.5 ||
      rt.left >= rb.right - 0.5 ||
      rt.bottom <= rb.top + 0.5 ||
      rt.top >= rb.bottom - 0.5
    );
    return {
      encontrado: true,
      rotuloBotao: botao.getAttribute("aria-label"),
      sobrepoe,
      textoVisivel: texto.textContent?.trim() === "Dados de exemplo: esta tela não mostra cargas reais.",
      textoDentro:
        rt.width > 0 &&
        rt.height > 0 &&
        rt.left >= rs.left - 0.5 &&
        rt.right <= rs.right + 0.5 &&
        rt.top >= rs.top - 0.5 &&
        rt.bottom <= rs.bottom + 0.5,
      textoRola: texto.scrollWidth <= texto.clientWidth + 1,
      texto: bordas(texto),
      botao: bordas(botao),
      faixa: bordas(faixa),
      sheet: bordas(sheet),
    };
  });
}

function registrarFaixaSheet(
  fase: string,
  viewport: Viewport,
  tema: string,
  medida: MedidaFaixaX,
): void {
  MEDICOES.faixaSheet.push({ fase, viewport: viewport.nome, tema, ...medida });
  gravarMedicoes();
  expect(medida.encontrado, `faixa/X do sheet ausentes em ${fase} (${viewport.nome}/${tema})`).toBe(
    true,
  );
  expect(medida.rotuloBotao).toBe("Fechar");
  expect(medida.textoVisivel, `literal S-13 incompleto em ${fase} (${viewport.nome}/${tema})`).toBe(
    true,
  );
  expect(medida.textoDentro, `texto S-13 fora do sheet em ${fase} (${viewport.nome}/${tema})`).toBe(
    true,
  );
  expect(medida.textoRola, `texto S-13 estourando a caixa em ${fase} (${viewport.nome}/${tema})`).toBe(
    true,
  );
  expect(
    medida.sobrepoe,
    `X cobre o literal S-13 em ${fase} (${viewport.nome}/${tema}): ${JSON.stringify(medida)}`,
  ).toBe(false);
}

async function medirAlvos(
  page: Page,
  viewport: Viewport,
  tema: string,
  contexto: string,
): Promise<void> {
  const threshold = viewport.width < 1024 ? 44 : 24;
  const medida = await page.evaluate((limite) => {
    const raizes = [
      document.querySelector<HTMLElement>("#conteudo"),
      document.querySelector<HTMLElement>('[data-testid="sheet-carga"]'),
    ].filter((el): el is HTMLElement => el !== null);
    const vistos = new Set<HTMLElement>();
    const candidatos: HTMLElement[] = [];
    for (const raiz of raizes) {
      for (const el of raiz.querySelectorAll<HTMLElement>(
        'a[href], button, input:not([type="hidden"]), select, textarea, [role="button"], [tabindex]:not([tabindex="-1"])',
      )) {
        if (!vistos.has(el)) {
          vistos.add(el);
          candidatos.push(el);
        }
      }
    }
    const visiveis = candidatos.filter((el) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return (
        r.width > 0 &&
        r.height > 0 &&
        s.visibility !== "hidden" &&
        s.display !== "none" &&
        !el.hasAttribute("disabled")
      );
    });
    const pequenos = visiveis
      .map((el) => {
        const r = el.getBoundingClientRect();
        return {
          tag: el.tagName.toLowerCase(),
          rotulo: (el.getAttribute("aria-label") || el.textContent || "")
            .trim()
            .replace(/\s+/g, " ")
            .slice(0, 70),
          w: Math.round(r.width * 10) / 10,
          h: Math.round(r.height * 10) / 10,
        };
      })
      .filter((item) => item.w < limite || item.h < limite);
    return { total: visiveis.length, threshold: limite, pequenos };
  }, threshold);
  const registro = { viewport: viewport.nome, tema, contexto, ...medida };
  MEDICOES.alvos.push(registro);
  gravarMedicoes();
  expect(
    medida.pequenos,
    `alvos abaixo de ${threshold}px em ${contexto} (${viewport.nome}/${tema}): ${JSON.stringify(
      medida.pequenos,
    )}`,
  ).toEqual([]);
}

async function medirContexto(
  page: Page,
  viewport: Viewport,
  tema: Tema,
  tela: string,
  estado: string,
  contextoAxe: string,
  opts: { capturar?: boolean; fullPage?: boolean } = {},
): Promise<void> {
  if (opts.capturar !== false) {
    await capturar(page, viewport, tema, tela, estado, opts.fullPage ?? false);
  }
  await medirAxe(page, viewport, tema, contextoAxe);
  await medirOverflow(page, viewport, tema, contextoAxe);
  await medirAlvos(page, viewport, tema, contextoAxe);
}

async function esperarMesa(page: Page): Promise<void> {
  await expect(page.getByRole("heading", { level: 1, name: "Expedição" })).toBeVisible({
    timeout: 20_000,
  });
  await expect(porTestId(page, "faixa-amostra-fase0")).toHaveText(AMOSTRA);
}

test.describe("P3-Fase 0 — evidência no head", () => {
  test("S-13, S-10, S-11, timeline humana, sheet e foco", async ({ page }) => {
    test.setTimeout(300_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginComoAdmin(page, lerCreds());
    await page.goto("/app/expedicao/fase0");
    await esperarMesa(page);

    await expect(porTestId(page, "lista-cargas").getByRole("article")).toHaveCount(4);
    await expect(porTestId(page, "mesa-fase0")).toContainText(
      "Sem sinal há 18 min · última posição às 08:42",
    );
    await expect(porTestId(page, "mesa-fase0")).toContainText("Sem posição recebida");
    await expect(porTestId(page, "mapa-modo-simplificado")).toHaveText(
      "Mapa em modo simplificado · OpenStreetMap",
    );
    await expect(page.getByText("© OpenStreetMap contributors")).toBeVisible();
    await expect(page.getByRole("list", { name: "Legenda do mapa" })).toBeVisible();
    // Texto longo da fixture (motorista de nome comprido) não é cortado nem gera overflow.
    await expect(porTestId(page, "lista-cargas")).toContainText(
      "Motorista Exemplo B de Nome Comprido",
    );

    // S-03: filtro sem resultado mantém os filtros e oferece limpar.
    await page.getByLabel("Buscar carga").fill("nao-existe-xyz");
    await expect(page.getByText("Nenhum resultado para este filtro.")).toBeVisible();
    await page.getByRole("button", { name: "Limpar filtros" }).first().click();
    await expect(porTestId(page, "lista-cargas").getByRole("article")).toHaveCount(4);

    const gatilho = page
      .getByTestId("lista-cargas")
      .getByRole("button", { name: "Ver detalhes" })
      .first();
    await expect(gatilho).toHaveAttribute("aria-expanded", "false");
    await gatilho.click();
    await expect(gatilho).toHaveAttribute("aria-expanded", "true");
    await expect(gatilho).toHaveAttribute("aria-controls", "detalhe-carga");
    const drawer = porTestId(page, "drawer-carga");
    await expect(drawer).toBeVisible();
    await expect(drawer).toContainText("Detalhes da carga");
    await expect(drawer).toContainText("Carga criada");
    await expect(drawer).toContainText("Rota iniciada");
    await expect(drawer).toContainText("Evento registrado");
    await expect(drawer).not.toContainText("shipment.");
    await expect(porTestId(page, "mesa-fase0")).not.toContainText("shipment.");
    await expect(porTestId(page, "faixa-amostra-fase0")).toHaveText(AMOSTRA);
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);
    await expect(gatilho).toBeFocused();

    // 390x844: sheet com faixa e atribuição visíveis, Esc fecha e devolve foco.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/app/expedicao/fase0");
    await esperarMesa(page);
    const gatilhoMobile = page
      .getByTestId("lista-cargas")
      .getByRole("button", { name: "Ver detalhes" })
      .first();
    await gatilhoMobile.click();
    const sheet = porTestId(page, "sheet-carga");
    await expect(sheet).toBeVisible();
    await expect(sheet.getByTestId("faixa-amostra-fase0")).toHaveText(AMOSTRA);
    await expect(sheet).toContainText("© OpenStreetMap contributors");
    await expect(sheet).toContainText("Linha do tempo");
    await expect(sheet).toContainText("Carga criada");
    await expect(sheet).not.toContainText("shipment.");
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await expect(gatilhoMobile).toBeFocused();

    const mapa = porTestId(page, "mapa-fase0");
    await expect(mapa).toBeVisible();
    const corDoMapa = await mapa.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(corDoMapa).not.toBe("");
    expect(corDoMapa).not.toBe("rgba(0, 0, 0, 0)");
  });

  test("pino do mapa — Enter/clique abrem o detalhe e Esc/X devolvem o foco ao pino", async ({
    page,
  }) => {
    test.setTimeout(300_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginComoAdmin(page, lerCreds());
    await page.goto("/app/expedicao/fase0");
    await esperarMesa(page);

    const pino = porTestId(page, "pino-fase0-carga-002");
    const registrarFoco = (contexto: string, abertura: string, fechamento: string) => {
      MEDICOES.focoPino.push({ contexto, abertura, fechamento, focoDevolvido: true });
      gravarMedicoes();
    };

    // Desktop: teclado no pino → Enter abre → Esc fecha → foco volta ao pino.
    await pino.focus();
    await expect(pino).toBeFocused();
    await page.keyboard.press("Enter");
    const drawer = porTestId(page, "drawer-carga");
    await expect(drawer).toBeVisible();
    await expect(drawer).toContainText("Detalhes da carga");
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);
    await expect(pino).toBeFocused();
    registrarFoco("desktop-1440x900", "Enter", "Esc");

    // Desktop: clique no pino → X (“Fechar detalhes”) → foco volta ao pino.
    await pino.click();
    await expect(drawer).toBeVisible();
    await drawer.getByRole("button", { name: "Fechar detalhes" }).click();
    await expect(drawer).toHaveCount(0);
    await expect(pino).toBeFocused();
    registrarFoco("desktop-1440x900", "clique", "X");

    // Mobile: clique no pino → sheet → Esc fecha → foco volta ao pino.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/app/expedicao/fase0");
    await esperarMesa(page);
    const pinoMobile = porTestId(page, "pino-fase0-carga-002");
    const sheet = porTestId(page, "sheet-carga");
    await pinoMobile.click();
    await expect(sheet).toBeVisible();
    await expect(sheet).toContainText("Detalhes da carga");
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await expect(pinoMobile).toBeFocused();
    registrarFoco("mobile-390x844", "clique", "Esc");

    // Mobile: clique no pino → sheet → X (Fechar) → foco volta ao pino.
    await pinoMobile.click();
    await expect(sheet).toBeVisible();
    await sheet.getByRole("button", { name: "Fechar", exact: true }).click();
    await expect(sheet).toHaveCount(0);
    await expect(pinoMobile).toBeFocused();
    registrarFoco("mobile-390x844", "clique", "X");
  });

  test("/ajuda/sobre — HTML inicial sem JS, 4 viewports × 2 temas, axe e atribuição única", async ({
    page,
    request,
    browser,
  }) => {
    test.setTimeout(300_000);
    const resposta = await request.get("/ajuda/sobre");
    expect(resposta.status()).toBe(200);
    const html = await resposta.text();
    const htmlSemScripts = html.replace(/<script[\s\S]*?<\/script>/g, "");
    fs.writeFileSync(path.join(EVIDENCIA, "html", "ajuda-sobre-inicial.html"), html);
    const conferencias = [
      ["Sobre e licenças", html.includes("Sobre e licenças")],
      ["Código-fonte (AGPL)", html.includes("Código-fonte (AGPL)")],
      ["Controlador e privacidade", html.includes("Controlador e privacidade")],
      ["Não configurado", html.includes("Não configurado")],
      ["atribuição no HTML server-rendered", htmlSemScripts.includes(ATRIBUICAO)],
      ["atribuição única no HTML sem scripts", htmlSemScripts.split(ATRIBUICAO).length - 1 === 1],
      [
        "Z8 fora da linha de atribuição",
        !new RegExp("Fleetbase|Fleet-Ops|Navigator|fleetbase\\.io|@fleetbase", "i").test(
          htmlSemScripts.replace(ATRIBUICAO, ""),
        ),
      ],
    ] as const;
    for (const [nome, ok] of conferencias) {
      expect(ok, `HTML inicial de /ajuda/sobre: ${nome}`).toBe(true);
    }
    MEDICOES.htmlInicial.push({
      url: "/ajuda/sobre",
      status: 200,
      bytes: html.length,
      conferencias: Object.fromEntries(conferencias.map(([nome, ok]) => [nome, ok])),
    });
    gravarMedicoes();

    const contextoNoJs = await browser.newContext({
      javaScriptEnabled: false,
      viewport: { width: 390, height: 844 },
    });
    const semJs = await contextoNoJs.newPage();
    await semJs.goto("/ajuda/sobre");
    await expect(semJs.getByRole("heading", { level: 1, name: "Sobre e licenças" })).toBeVisible();
    await expect(semJs.getByText("Código-fonte (AGPL)", { exact: false }).first()).toBeVisible();
    await expect(semJs.getByText("Não configurado").first()).toBeVisible();
    await contextoNoJs.close();

    for (const viewport of VIEWPORTS) {
      for (const tema of TEMAS) {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await page.goto("/ajuda/sobre");
        await expect(
          page.getByRole("heading", { level: 1, name: "Sobre e licenças" }),
        ).toBeVisible();
        await aplicarTema(page, tema);
        await expect(page.getByText(ATRIBUICAO)).toBeVisible();
        await expect(page.getByRole("link", { name: "Política de privacidade" })).toBeVisible();
        await expect(page.getByRole("link", { name: "Termos de uso" })).toBeVisible();
        await expect(page.getByText("Código-fonte (AGPL): Não configurado")).toBeVisible();
        await expect(page.locator("body")).not.toContainText("Nexus");
        await medirContexto(page, viewport, tema, "sobre", "inicial", "sobre", {
          fullPage: true,
        });
      }
    }
  });

  test("Expedição — 4 viewports × 2 temas × estados S-01/S-02/S-03/S-04/S-07/S-10/S-11/S-13", async ({
    page,
  }) => {
    test.setTimeout(600_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginComoAdmin(page, lerCreds());

    for (const viewport of VIEWPORTS) {
      for (const tema of TEMAS) {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });

        await page.goto("/app/expedicao/fase0");
        await esperarMesa(page);
        await aplicarTema(page, tema);
        await expect(porTestId(page, "lista-cargas").getByRole("article")).toHaveCount(4);
        await expect(porTestId(page, "mesa-fase0")).toContainText(
          "Sem sinal há 18 min · última posição às 08:42",
        );
        await expect(porTestId(page, "mesa-fase0")).toContainText("Sem posição recebida");
        await expect(porTestId(page, "mapa-modo-simplificado")).toHaveText(
          "Mapa em modo simplificado · OpenStreetMap",
        );
        await expect(page.getByRole("list", { name: "Legenda do mapa" })).toBeVisible();
        await medirContexto(page, viewport, tema, "expedicao", "dados", "expedicao-dados");

        // Texto longo da fixture (R-DS-04): quebra/ajuste, nunca corte por ellipsis.
        const textoLongo = page.getByText("Motorista Exemplo B de Nome Comprido");
        const medidaTexto = await textoLongo.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const s = getComputedStyle(el);
          return {
            clientWidth: el.clientWidth,
            scrollWidth: el.scrollWidth,
            height: Math.round(r.height * 10) / 10,
            whiteSpace: s.whiteSpace,
            textOverflow: s.textOverflow,
            overflow: s.overflow,
          };
        });
        expect(medidaTexto.scrollWidth).toBeLessThanOrEqual(medidaTexto.clientWidth + 1);
        expect(medidaTexto.textOverflow).not.toBe("ellipsis");
        MEDICOES.textoLongo.push({
          viewport: viewport.nome,
          tema,
          ...medidaTexto,
          cortado: medidaTexto.textOverflow === "ellipsis",
        });
        gravarMedicoes();
        if (viewport.mobile) {
          await textoLongo.scrollIntoViewIfNeeded();
          // Recua o scroll para o cartão não ficar sob a faixa S-13 sticky na captura.
          await page.evaluate(() => document.querySelector("#conteudo")?.scrollBy(0, -72));
          await capturar(page, viewport, tema, "expedicao", "dados-texto-longo");
          await page.evaluate(() => {
            document.querySelector("#conteudo")?.scrollTo(0, 0);
            window.scrollTo(0, 0);
          });
        }

        const gatilho = page
          .getByTestId("lista-cargas")
          .getByRole("button", { name: "Ver detalhes" })
          .first();
        await gatilho.click();
        const detalhe =
          viewport.width >= 1280
            ? porTestId(page, "drawer-carga")
            : porTestId(page, "sheet-carga");
        await expect(detalhe).toBeVisible();
        await expect(detalhe).toContainText("Linha do tempo");
        await expect(detalhe).toContainText("Carga criada");
        await expect(detalhe).toContainText("Evento registrado");
        await expect(detalhe).not.toContainText("shipment.");
        if (viewport.width < 1280) {
          await expect(detalhe.getByTestId("faixa-amostra-fase0")).toHaveText(AMOSTRA);
          await expect(detalhe).toContainText("© OpenStreetMap contributors");
          registrarFaixaSheet("base-100", viewport, tema, await medirFaixaVersusX(page));
        } else {
          await expect(porTestId(page, "faixa-amostra-fase0")).toHaveText(AMOSTRA);
        }
        await medirContexto(page, viewport, tema, "expedicao", "detalhe", "expedicao-detalhe");
        await detalhe.getByRole("button", { name: "Fechar detalhes" }).click();
        await expect(detalhe).toHaveCount(0);

        await page.getByLabel("Buscar carga").fill("nao-existe-xyz");
        await expect(page.getByText("Nenhum resultado para este filtro.")).toBeVisible();
        await expect(porTestId(page, "faixa-amostra-fase0")).toHaveText(AMOSTRA);
        await medirContexto(
          page,
          viewport,
          tema,
          "expedicao",
          "filtro-vazio",
          "expedicao-filtro-vazio",
        );

        await page.goto("/app/expedicao/fase0?estado=carregando");
        await esperarMesa(page);
        await aplicarTema(page, tema);
        await expect(porTestId(page, "estado-carregando").getByRole("status")).toHaveText(
          "Carregando…",
        );
        await medirContexto(
          page,
          viewport,
          tema,
          "expedicao",
          "carregando",
          "expedicao-carregando",
        );

        await page.goto("/app/expedicao/fase0?estado=vazio");
        await esperarMesa(page);
        await aplicarTema(page, tema);
        await expect(page.getByText("Nenhuma carga para acompanhar")).toBeVisible();
        await expect(
          page.getByText("As cargas criadas para esta organização aparecem aqui."),
        ).toBeVisible();
        await medirContexto(page, viewport, tema, "expedicao", "vazio", "expedicao-vazio");

        await page.goto("/app/expedicao/fase0?estado=erro");
        await esperarMesa(page);
        await aplicarTema(page, tema);
        await expect(page.getByText(TEXTO_ERRO_5XX)).toBeVisible();
        await expect(page.getByRole("button", { name: "Tentar novamente" })).toBeVisible();
        await expect(porTestId(page, "mesa-fase0")).not.toContainText(
          /stack|INTERNAL_ERROR|http/i,
        );
        await medirContexto(page, viewport, tema, "expedicao", "erro-5xx", "expedicao-erro-5xx");

        await page.goto("/app/expedicao/fase0?estado=erro-rede");
        await esperarMesa(page);
        await aplicarTema(page, tema);
        await expect(page.getByText(TEXTO_ERRO_REDE)).toBeVisible();
        await medirContexto(page, viewport, tema, "expedicao", "erro-rede", "expedicao-erro-rede");

        await page.goto("/app/expedicao/fase0?carga=nao-existe");
        if (viewport.width < 1280) {
          // Com o sheet modal aberto, o restante da página sai da árvore de
          // acessibilidade; a âncora de espera é o próprio sheet + faixa.
          const sheet404 = porTestId(page, "sheet-carga");
          await expect(sheet404).toBeVisible({ timeout: 20_000 });
          await expect(sheet404.getByTestId("faixa-amostra-fase0")).toHaveText(AMOSTRA);
        } else {
          await esperarMesa(page);
        }
        await aplicarTema(page, tema);
        const alvo404 =
          viewport.width >= 1280
            ? porTestId(page, "detalhe-404")
            : porTestId(page, "sheet-carga");
        await expect(alvo404).toContainText("Carga não encontrada");
        await expect(alvo404).toContainText(
          "Esta carga não existe ou não está disponível para esta organização.",
        );
        if (viewport.width < 1280) {
          await expect(alvo404.getByTestId("faixa-amostra-fase0")).toHaveText(AMOSTRA);
        } else {
          await expect(porTestId(page, "faixa-amostra-fase0")).toHaveText(AMOSTRA);
        }
        await medirContexto(page, viewport, tema, "expedicao", "nao-encontrada", "expedicao-404");
      }
    }
  });

  test("reflow 200%/400% com prints e teclado, zoom de texto 200%, reduced-motion e forced-colors", async ({
    page,
  }) => {
    test.setTimeout(600_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginComoAdmin(page, lerCreds());

    const REFLOW = [
      { rotulo: "1440-200", width: 720, height: 900 },
      { rotulo: "1440-400", width: 360, height: 900 },
      { rotulo: "1280-200", width: 640, height: 800 },
      { rotulo: "1280-400", width: 320, height: 800 },
    ] as const;

    // Roteiro real de teclado desde o início do documento até “Ver detalhes”:
    // Tab repetido (limite de segurança), Enter abre, Esc fecha e devolve o foco.
    const tecladoAteAbrirDetalhe = async () => {
      const sequencia: string[] = [];
      let encontrou = false;
      for (let passo = 0; passo < 80; passo++) {
        await page.keyboard.press("Tab");
        const atual = await page.evaluate(() => {
          const el = document.activeElement as HTMLElement | null;
          if (!el || el === document.body) return null;
          return {
            tag: el.tagName.toLowerCase(),
            rotulo: (el.getAttribute("aria-label") || el.textContent || "")
              .trim()
              .replace(/\s+/g, " ")
              .slice(0, 70),
          };
        });
        if (!atual) break;
        if (passo < 12) sequencia.push(`${atual.tag}:${atual.rotulo}`);
        if (atual.tag === "button" && atual.rotulo === "Ver detalhes") {
          encontrou = true;
          sequencia.push(`${atual.tag}:${atual.rotulo}`);
          break;
        }
      }
      expect(encontrou, "Tab deve alcançar a ação primária “Ver detalhes”").toBe(true);
      await page.keyboard.press("Enter");
      const detalhe = porTestId(page, "sheet-carga");
      await expect(detalhe).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(detalhe).toHaveCount(0);
      const focoDevolvido = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        return el?.textContent?.trim() === "Ver detalhes";
      });
      expect(focoDevolvido, "Esc deve devolver o foco ao gatilho da ação primária").toBe(true);
      return { tabulacoes: sequencia.length, sequencia };
    };

    for (const tema of TEMAS) {
      for (const alvo of REFLOW) {
        const viewport: Viewport = {
          nome: `reflow-${alvo.rotulo}`,
          width: alvo.width,
          height: alvo.height,
          mobile: alvo.width < 1024,
        };
        await page.setViewportSize({ width: alvo.width, height: alvo.height });
        const antes = MEDICOES.overflow.length;

        await page.goto("/app/expedicao/fase0");
        await esperarMesa(page);
        await aplicarTema(page, tema);
        await medirOverflow(page, viewport, tema, `reflow-${alvo.rotulo}-expedicao-dados`);
        await capturar(page, viewport, tema, "expedicao", "reflow-dados");

        const teclado = await tecladoAteAbrirDetalhe();
        // Reabre pela ação primária para capturar o detalhe em reflow.
        await page
          .getByTestId("lista-cargas")
          .getByRole("button", { name: "Ver detalhes" })
          .first()
          .focus();
        await page.keyboard.press("Enter");
        await expect(porTestId(page, "sheet-carga")).toBeVisible();
        await medirOverflow(page, viewport, tema, `reflow-${alvo.rotulo}-expedicao-detalhe`);
        await capturar(page, viewport, tema, "expedicao", "reflow-detalhe");
        await page.keyboard.press("Escape");
        await expect(porTestId(page, "sheet-carga")).toHaveCount(0);

        await page.goto("/ajuda/sobre");
        await expect(
          page.getByRole("heading", { level: 1, name: "Sobre e licenças" }),
        ).toBeVisible();
        await aplicarTema(page, tema);
        await medirOverflow(page, viewport, tema, `reflow-${alvo.rotulo}-sobre`);
        await capturar(page, viewport, tema, "ajuda", "reflow-sobre", true);
        MEDICOES.reflow.push({
          rotulo: alvo.rotulo,
          zoom: alvo.rotulo.endsWith("200") ? "200%" : "400%",
          base: alvo.rotulo.startsWith("1440") ? "1440x900" : "1280x800",
          larguraCssEquivalente: alvo.width,
          tema,
          semOverflow: MEDICOES.overflow.slice(antes).every((m) => m.overflow === false),
          prints: [
            `capturas/${viewport.nome}-${tema}-expedicao-reflow-dados.png`,
            `capturas/${viewport.nome}-${tema}-expedicao-reflow-detalhe.png`,
            `capturas/${viewport.nome}-${tema}-ajuda-reflow-sobre.png`,
          ],
          teclado: { ...teclado, acaoPrimaria: "Ver detalhes", fechamento: "Esc", focoDevolvido: true },
        });
        gravarMedicoes();
      }
    }

    // R-DS-11 — zoom de texto 200% (tamanho de fonte raiz em 200%) nos 4
    // viewports × 2 temas: dados, detalhe e /ajuda/sobre sem overflow horizontal.
    for (const tema of TEMAS) {
      for (const viewport of VIEWPORTS) {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await page.goto("/app/expedicao/fase0");
        await esperarMesa(page);
        await aplicarTema(page, tema);
        await page.evaluate(() => {
          document.documentElement.style.fontSize = "200%";
        });
        const overflowDados = await medirOverflow(
          page,
          viewport,
          tema,
          `zoom-texto-200-${viewport.nome}-dados`,
        );
        await capturar(page, viewport, tema, "expedicao", "texto-zoom-200");
        await page
          .getByTestId("lista-cargas")
          .getByRole("button", { name: "Ver detalhes" })
          .first()
          .click();
        const detalhe = viewport.width < 1280 ? porTestId(page, "sheet-carga") : porTestId(page, "drawer-carga");
        await expect(detalhe).toBeVisible();
        const overflowDetalhe = await medirOverflow(
          page,
          viewport,
          tema,
          `zoom-texto-200-${viewport.nome}-detalhe`,
        );
        let medidaTopo: MedidaFaixaX | null = null;
        let medidaRolada: MedidaFaixaX | null = null;
        if (viewport.width < 1280) {
          await expect(detalhe.getByTestId("faixa-amostra-fase0")).toHaveText(AMOSTRA);
          medidaTopo = await medirFaixaVersusX(page);
          registrarFaixaSheet("zoom-200-topo", viewport, tema, medidaTopo);
          await capturar(page, viewport, tema, "expedicao", "texto-zoom-200-detalhe");
          // Com a faixa sticky fixada no topo após rolar, o X já saiu de cena.
          await detalhe.evaluate((el) => {
            el.scrollTop = Math.min(240, el.scrollHeight - el.clientHeight);
          });
          await page.waitForTimeout(80);
          medidaRolada = await medirFaixaVersusX(page);
          registrarFaixaSheet("zoom-200-rolado", viewport, tema, medidaRolada);
          await detalhe.evaluate((el) => {
            el.scrollTop = 0;
          });
        } else {
          // No desktop, volta ao topo para o print mostrar cabeçalho do drawer e faixa.
          await page.evaluate(() => {
            window.scrollTo(0, 0);
            document.querySelector<HTMLElement>("#conteudo")?.scrollTo(0, 0);
          });
          await page.waitForTimeout(80);
          await capturar(page, viewport, tema, "expedicao", "texto-zoom-200-detalhe");
        }
        await page.keyboard.press("Escape");
        await expect(detalhe).toHaveCount(0);

        await page.goto("/ajuda/sobre");
        await expect(
          page.getByRole("heading", { level: 1, name: "Sobre e licenças" }),
        ).toBeVisible();
        await aplicarTema(page, tema);
        await page.evaluate(() => {
          document.documentElement.style.fontSize = "200%";
        });
        const overflowSobre = await medirOverflow(
          page,
          viewport,
          tema,
          `zoom-texto-200-${viewport.nome}-sobre`,
        );
        await capturar(page, viewport, tema, "ajuda", "texto-zoom-200");
        MEDICOES.zoomTexto.push({
          viewport: viewport.nome,
          tema,
          zoomTexto: "200%",
          fonteRaiz: "32px",
          contextos: ["expedicao-dados", "expedicao-detalhe", "ajuda-sobre"],
          semOverflow:
            !overflowDados.overflow && !overflowDetalhe.overflow && !overflowSobre.overflow,
          overflow: {
            dados: overflowDados.overflow,
            detalhe: overflowDetalhe.overflow,
            sobre: overflowSobre.overflow,
          },
          ...(medidaTopo ? { faixaSheet: { topo: medidaTopo, rolado: medidaRolada } } : {}),
        });
        gravarMedicoes();
        await page.evaluate(() => {
          document.documentElement.style.fontSize = "";
        });
      }
    }

    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/app/expedicao/fase0");
    await esperarMesa(page);
    await aplicarTema(page, "escuro");
    await expect(porTestId(page, "lista-cargas").getByRole("article")).toHaveCount(4);
    await page
      .getByTestId("lista-cargas")
      .getByRole("button", { name: "Ver detalhes" })
      .first()
      .click();
    await expect(porTestId(page, "sheet-carga")).toBeVisible();
    await capturar(page, VIEWPORTS[2]!, "escuro", "expedicao", "reduced-motion");
    await page.keyboard.press("Escape");
    MEDICOES.preferencias.push({ preferencia: "prefers-reduced-motion: reduce", interacao: "ok" });

    await page.emulateMedia({ reducedMotion: "no-preference", forcedColors: "active" });
    await page.goto("/app/expedicao/fase0");
    await esperarMesa(page);
    await aplicarTema(page, "escuro");
    await page
      .getByTestId("lista-cargas")
      .getByRole("button", { name: "Ver detalhes" })
      .first()
      .click();
    await expect(porTestId(page, "sheet-carga")).toBeVisible();
    await capturar(page, VIEWPORTS[2]!, "escuro", "expedicao", "forced-colors");
    await expect(porTestId(page, "sheet-carga")).toContainText("Carga criada");
    await page.keyboard.press("Escape");
    MEDICOES.preferencias.push({ preferencia: "forced-colors: active", interacao: "ok" });
    await page.emulateMedia({ forcedColors: "none" });
    gravarMedicoes();
  });

  test("dois tenants sintéticos white-label (padrão + acento/nome diferentes)", async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const RAIZ = process.cwd();
    const credsPath = path.join(RAIZ, ".e2e-creds.json");
    let creds = lerCreds() as unknown as {
      org_id: string;
      password: string;
      users?: Record<string, { id: string; email: string }>;
      duas_orgs?: { org_b_id: string; usuario_email: string };
    };
    if (!creds.duas_orgs) {
      execNpx(["tsx", "scripts/seed-e2e-duas-organizacoes.ts"], { stdio: "inherit" });
      creds = JSON.parse(fs.readFileSync(credsPath, "utf8")) as typeof creds;
    }
    const orgBId = creds.duas_orgs?.org_b_id;
    if (!orgBId) {
      throw new Error("seed-e2e-duas-organizacoes não gravou org_b_id em .e2e-creds.json");
    }

    const admin = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
      { auth: { autoRefreshToken: false, persistSession: false } },
    );
    // Usuário sintético exclusivo da org B (um tenant por usuário): evita o
    // seletor multi-org no 320 e prova a marca do segundo tenant com login próprio.
    const emailB = "e2e-expedicao-marca-b@nexus.test";
    const listaUsuarios = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
    const existente = listaUsuarios.data.users.find((u) => u.email === emailB);
    let userIdB: string;
    if (existente) {
      userIdB = existente.id;
      const { error } = await admin.auth.admin.updateUserById(userIdB, { password: creds.password });
      if (error) throw new Error(`resetar senha do usuário B: ${error.message}`);
    } else {
      const { data: criado, error } = await admin.auth.admin.createUser({
        email: emailB,
        password: creds.password,
        email_confirm: true,
        user_metadata: { full_name: "Gestor Marca B Exemplo" },
      });
      if (error || !criado?.user) throw new Error(`criar usuário B: ${error?.message}`);
      userIdB = criado.user.id;
    }
    const { data: membroB, error: erroMembroBusca } = await admin
      .from("user_organizations")
      .select("user_id")
      .eq("user_id", userIdB)
      .eq("organization_id", orgBId)
      .maybeSingle();
    if (erroMembroBusca) throw new Error(`buscar membership B: ${erroMembroBusca.message}`);
    if (membroB) {
      const { error } = await admin
        .from("user_organizations")
        .update({ role: "manager", revoked_at: null } as never)
        .eq("user_id", userIdB)
        .eq("organization_id", orgBId);
      if (error) throw new Error(`atualizar membership B: ${error.message}`);
    } else {
      const { error } = await admin.from("user_organizations").insert({
        user_id: userIdB,
        organization_id: orgBId,
        role: "manager",
        accepted_at: new Date().toISOString(),
      } as never);
      if (error) throw new Error(`inserir membership B: ${error.message}`);
    }
    const { data: orgAntes, error: erroLeitura } = await admin
      .from("organizations")
      .select("settings")
      .eq("id", orgBId)
      .maybeSingle();
    if (erroLeitura) throw new Error(`ler settings da org B: ${erroLeitura.message}`);
    const settingsAntes = (orgAntes?.settings ?? {}) as Record<string, unknown>;
    const brandingAntes = settingsAntes.branding;
    const marcaB = { app_name: "Transportes Aurora Exemplo", accent_hex: "#0f6b5c" };
    const settingsComMarca = {
      ...settingsAntes,
      branding: {
        ...(typeof brandingAntes === "object" && brandingAntes !== null ? brandingAntes : {}),
        ...marcaB,
      },
    };
    const { error: erroMarca } = await admin
      .from("organizations")
      .update({ settings: settingsComMarca } as never)
      .eq("id", orgBId);
    if (erroMarca) throw new Error(`gravar marca sintética na org B: ${erroMarca.message}`);

    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto("/login");
      await page.locator("#email").fill(emailB);
      await page.locator("#password").fill(creds.password);
      await page.getByRole("button", { name: /entrar/i }).click();
      await page.waitForURL(/\/app(\/|$)/, { timeout: 30_000 });
      await page.goto("/app/expedicao/fase0");
      await esperarMesa(page);
      await expect(page.getByTitle("Transportes Aurora Exemplo")).toBeVisible();
      await expect(page.locator("#marca-organizacao")).toHaveCount(1);
      const acentosB = {} as Record<Tema, string>;
      for (const tema of TEMAS) {
        await aplicarTema(page, tema);
        acentosB[tema] = await page.evaluate(() =>
          getComputedStyle(document.body).getPropertyValue("--color-accent").trim(),
        );
        expect(acentosB[tema], `acento do tenant B em ${tema}`).not.toBe("");
      }
      expect(acentosB.claro, "acento do tenant B difere entre os temas").not.toBe(acentosB.escuro);

      for (const viewport of VIEWPORTS) {
        for (const tema of TEMAS) {
          await page.setViewportSize({ width: viewport.width, height: viewport.height });
          await page.goto("/app/expedicao/fase0");
          await esperarMesa(page);
          await aplicarTema(page, tema);
          if (viewport.width >= 1024) {
            await expect(page.getByTitle("Transportes Aurora Exemplo")).toBeVisible();
          }
          await expect(page.locator("#marca-organizacao")).toHaveCount(1);
          await expect(page.locator("body")).not.toContainText("Nexus");
          const accentAtual = await page.evaluate(() =>
            getComputedStyle(document.body).getPropertyValue("--color-accent").trim(),
          );
          expect(accentAtual, `acento do tenant B em ${viewport.nome}/${tema}`).toBe(
            acentosB[tema],
          );
          await medirContexto(
            page,
            viewport,
            tema,
            "white-label-b",
            "dados",
            "white-label-b-dados",
          );
        }
      }

      MEDICOES.doisTenants.push({
        orgA: creds.org_id,
        orgB: orgBId,
        marcaB,
        usuarioB: emailB,
        acentosB,
        distintoEntreTemas: acentosB.claro !== acentosB.escuro,
      });
      gravarMedicoes();
    } finally {
      const semBranding = { ...settingsAntes };
      delete semBranding.branding;
      await admin
        .from("organizations")
        .update({
          settings: brandingAntes === undefined ? semBranding : settingsAntes,
        } as never)
        .eq("id", orgBId);
    }
  });

  test("rodapé do menu — Código-fonte (AGPL) e Sobre e licenças em desktop, gaveta e rail", async ({
    page,
  }) => {
    test.setTimeout(420_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginComoAdmin(page, lerCreds());

    const medirAlvosRodape = async (viewport: Viewport, tema: string, contexto: string) => {
      const limite = viewport.width < 1024 ? 44 : 24;
      const itens = await page
        .getByTestId("rodape-ajuda")
        .locator('a, [role="note"]')
        .evaluateAll((els) =>
          els.map((el) => {
            const r = el.getBoundingClientRect();
            return {
              w: Math.round(r.width * 10) / 10,
              h: Math.round(r.height * 10) / 10,
              rotulo: (el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 60),
            };
          }),
        );
      expect(itens.length, `itens do rodapé em ${contexto}`).toBe(2);
      for (const item of itens) {
        expect(item.w, `${contexto}: largura de ${item.rotulo}`).toBeGreaterThanOrEqual(limite);
        expect(item.h, `${contexto}: altura de ${item.rotulo}`).toBeGreaterThanOrEqual(limite);
      }
      MEDICOES.alvos.push({
        viewport: viewport.nome,
        tema,
        contexto,
        total: itens.length,
        threshold: limite,
        itens,
        pequenos: itens.filter((i) => i.w < limite || i.h < limite),
      });
      gravarMedicoes();
    };

    const conferirRodape = async (escopo: Locator) => {
      await expect(escopo.getByText("Código-fonte (AGPL)", { exact: false })).toBeVisible();
      await expect(escopo.getByText("Não configurado", { exact: false })).toBeVisible();
      const sobre = escopo.getByRole("link", { name: "Sobre e licenças" });
      await expect(sobre).toHaveAttribute("href", "/ajuda/sobre");
      // Sem C-06 configurado não existe link externo falso.
      await expect(escopo.locator('a[href^="http"]')).toHaveCount(0);
      return sobre;
    };

    // Desktop expandido — 1440×900 e 1280×800, claro e escuro.
    for (const viewport of VIEWPORTS.slice(0, 2)) {
      for (const tema of TEMAS) {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await page.goto("/app/expedicao/fase0");
        await esperarMesa(page);
        await aplicarTema(page, tema);
        const footer = porTestId(page, "rodape-ajuda");
        await expect(footer).toBeVisible();
        await conferirRodape(footer);
        // Sinal de rolagem: aparece no topo se o menu passa da dobra e some ao fim.
        const nav = page.locator('[data-slot="sidebar-content"] nav');
        const sinal = porTestId(page, "sidebar-sinal-rolagem");
        if (viewport.width === 1440 || viewport.width === 1280) {
          await expect(sinal).toBeVisible();
          await nav.evaluate((el) => {
            el.scrollTop = el.scrollHeight;
          });
          await expect(sinal).toHaveCount(0);
          await nav.evaluate((el) => {
            el.scrollTop = 0;
          });
          await expect(sinal).toBeVisible();
        }
        // Ordem no rodapé: Configurações < Ajuda < versão. O rodapé de versão só
        // existe quando `/api/v1/system/version` traz `current_version` (o seed
        // do CI pode não trazer); com versão presente, ela fica depois de Ajuda.
        await expect(footer).toBeVisible();
        const ordem = await page.evaluate(() => {
          const config = document.querySelector<HTMLAnchorElement>(
            '[data-slot="sidebar-footer"] a[href="/app/settings"]',
          );
          const ajuda = document.querySelector<HTMLElement>('[data-testid="rodape-ajuda"]');
          const versao = document.querySelector<HTMLElement>('[data-slot="sidebar-footer"] p');
          if (!config || !ajuda) return null;
          return {
            configAntes:
              (config.compareDocumentPosition(ajuda) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
            versaoPresente: versao !== null,
            ajudaAntesVersao: versao
              ? (ajuda.compareDocumentPosition(versao) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
              : null,
          };
        });
        expect(ordem, "ordem Configurações < Ajuda no rodapé").not.toBeNull();
        expect(ordem!.configAntes, "Configurações vem antes de Ajuda").toBe(true);
        if (ordem!.versaoPresente) {
          expect(ordem!.ajudaAntesVersao, "Ajuda vem antes da versão").toBe(true);
        }
        // (A ordem Ajuda < versão com versão renderizada também é provada no
        // unitário `rodape-menu-ajuda`, que monta o VersionFooter.)
        await medirAlvosRodape(viewport, tema, `shell-${viewport.nome}-${tema}-desktop-expandido`);
        await medirOverflow(page, viewport, tema, `shell-${viewport.nome}-${tema}-desktop-expandido`);
        await medirAxe(page, viewport, tema, `shell-${viewport.nome}-${tema}-desktop-expandido`);
        await capturar(page, viewport, tema, "shell", "desktop-expandido");
      }
    }

    // Teclado: foco no link de Ajuda e Enter leva a /ajuda/sobre.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/app/expedicao/fase0");
    await esperarMesa(page);
    await aplicarTema(page, "claro");
    const sobreTeclado = page
      .getByTestId("rodape-ajuda")
      .getByRole("link", { name: "Sobre e licenças" });
    await sobreTeclado.focus();
    await expect(sobreTeclado).toBeFocused();
    await sobreTeclado.press("Enter");
    await expect(page).toHaveURL(/\/ajuda\/sobre$/);
    await expect(page.getByRole("heading", { level: 1, name: "Sobre e licenças" })).toBeVisible();

    // Rail recolhido — 1440×900 e 1280×800, claro e escuro.
    for (const viewport of VIEWPORTS.slice(0, 2)) {
      for (const tema of TEMAS) {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await page.goto("/app/expedicao/fase0");
        await esperarMesa(page);
        await aplicarTema(page, tema);
        const aside = page.locator('[data-slot="sidebar"]').first();
        if ((await aside.getAttribute("data-state")) !== "collapsed") {
          const recolher = page.locator(
            '[data-slot="sidebar"] button[aria-controls="sidebar-nav-desktop"][aria-label="Recolher menu"]',
          );
          await expect(recolher).toBeVisible();
          await recolher.click();
        }
        await expect(aside).toHaveAttribute("data-state", "collapsed");
        const footer = porTestId(page, "rodape-ajuda");
        const nota = footer.getByRole("note", { name: "Código-fonte (AGPL): Não configurado" });
        await expect(nota).toBeVisible();
        const sobreRail = footer.getByRole("link", { name: "Sobre e licenças" });
        await expect(sobreRail).toBeVisible();
        await expect(sobreRail).toHaveAttribute("href", "/ajuda/sobre");
        await expect(footer.locator('a[href^="http"]')).toHaveCount(0);
        await medirAlvosRodape(viewport, tema, `shell-${viewport.nome}-${tema}-rail-recolhido`);
        await medirOverflow(page, viewport, tema, `shell-${viewport.nome}-${tema}-rail-recolhido`);
        await medirAxe(page, viewport, tema, `shell-${viewport.nome}-${tema}-rail-recolhido`);
        await capturar(page, viewport, tema, "shell", "rail-recolhido");
        // Tooltip do rail: hover no item honesto e foco no link de Ajuda.
        await nota.hover();
        await expect(page.getByRole("tooltip")).toContainText(
          "Código-fonte (AGPL): Não configurado",
          { timeout: 4000 },
        );
        await sobreRail.focus();
        await expect(page.getByRole("tooltip")).toContainText("Sobre e licenças", {
          timeout: 4000,
        });
        await page.mouse.move(0, 0);
      }
    }

    // Gaveta mobile — 390×844 e 320×700, claro e escuro.
    for (const viewport of VIEWPORTS.slice(2)) {
      for (const tema of TEMAS) {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await page.goto("/app/expedicao/fase0");
        await esperarMesa(page);
        await aplicarTema(page, tema);
        await page.getByRole("button", { name: "Abrir navegação" }).click();
        const dialog = page.getByRole("dialog");
        await expect(dialog).toBeVisible();
        const footer = dialog.getByTestId("rodape-ajuda");
        await expect(footer).toBeVisible();
        const sobre = await conferirRodape(footer);
        await medirAlvosRodape(viewport, tema, `shell-${viewport.nome}-${tema}-gaveta`);
        await medirOverflow(page, viewport, tema, `shell-${viewport.nome}-${tema}-gaveta`);
        await medirAxe(page, viewport, tema, `shell-${viewport.nome}-${tema}-gaveta`);
        await capturar(page, viewport, tema, "shell", "gaveta-rodape");
        if (viewport.nome === "390x844" && tema === "claro") {
          await sobre.click();
          await expect(page).toHaveURL(/\/ajuda\/sobre$/);
          await expect(
            page.getByRole("heading", { level: 1, name: "Sobre e licenças" }),
          ).toBeVisible();
        } else {
          await dialog.getByRole("button", { name: "Fechar menu" }).click();
          await expect(dialog).toHaveCount(0);
        }
      }
    }
  });
});
