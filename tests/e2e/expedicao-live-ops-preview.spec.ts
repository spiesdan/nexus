/**
 * PRÉVIA F1 — Expedição v2 (Live Ops) na casca real do Nexus.
 *
 * Mede e captura 1440×900, 1280×900, 390×844 e 320×700, claro/escuro:
 * geometria (mapa ≥60/≥40% da largura útil, sheet ≤34% e mapa ≥60% visível no
 * mobile), drawer em coluna/ sheet, timeline, foco/Esc, axe WCAG 2.0/2.1/2.2 AA,
 * overflow X, estados honestos, massa de 250 cargas, pinos/clusters/legenda/
 * follow/polling e papel viewer somente leitura.
 *
 * Evidências em `.superpowers/evidence/expedicao-live-ops/`.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import * as path from "node:path";

import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";

const EVIDENCE = path.join(process.cwd(), ".superpowers", "evidence", "expedicao-live-ops");
mkdirSync(EVIDENCE, { recursive: true });

const PREVIEW = "/app/expedicao/preview";
const ID_101 = "c1010000-0000-4000-8000-000000000101";

test.describe.configure({ timeout: 600_000 });

const preview = (page: Page) => page.locator('[data-f1-preview="true"]');
const mapaArea = (page: Page) => page.locator('[data-f1-mapa-area="true"]');
const mapaBox = (page: Page) => page.locator('[data-testid="f1-mapa"]');
const fila = (page: Page) => page.locator('[data-f1-fila="true"]');
const card = (page: Page, numero: number) => page.locator(`[data-f1-carga-numero="${numero}"]`);

async function esperarMapa(page: Page) {
  await expect(mapaBox(page)).toHaveAttribute("data-mapa-pronto", "true", { timeout: 30_000 });
  await page.waitForTimeout(300);
}

async function esperarDados(page: Page, total = 4) {
  await expect(preview(page)).toHaveAttribute("data-f1-total", String(total), { timeout: 20_000 });
  await expect(preview(page).locator('[data-f1-estado="carregando"]')).toHaveCount(0);
}

async function setTheme(page: Page, theme: "light" | "dark") {
  await page.evaluate((t) => {
    document.documentElement.dataset.theme = t;
    document.documentElement.style.colorScheme = t;
  }, theme);
  await page.waitForTimeout(120);
  if ((await mapaBox(page).count()) > 0) {
    await expect(mapaBox(page)).toHaveAttribute("data-mapa-pronto", "true", { timeout: 30_000 });
    await page.waitForTimeout(250);
  }
}

async function afirmarTema(page: Page, theme: "light" | "dark") {
  const medido = await page.evaluate(() => {
    const el = document.querySelector<HTMLElement>('[data-f1-preview="true"]');
    const bg = el ? getComputedStyle(el).backgroundColor : "";
    const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(bg);
    const avg = m ? (Number(m[1]) + Number(m[2]) + Number(m[3])) / 3 : null;
    return { dataTheme: document.documentElement.dataset.theme, bg, avg };
  });
  expect(medido.dataTheme, `data-theme em ${theme}`).toBe(theme);
  expect(medido.avg, `fundo ${medido.bg} em ${theme}`).not.toBeNull();
  if (theme === "light") expect(medido.avg!).toBeGreaterThan(180);
  else expect(medido.avg!).toBeLessThan(80);
  return medido;
}


// ── Banner de dados de exemplo (fixtures) + contraste medido (WCAG) ─────────
const TEXTO_DO_BANNER = "Dados de exemplo: esta tela não mostra cargas reais.";

async function afirmarBannerFixtures(page: Page) {
  const banner = page.getByTestId("f1-banner-fixtures");
  await expect(banner).toBeVisible();
  await expect(banner).toContainText(TEXTO_DO_BANNER);
  await expect(banner).not.toHaveAttribute("aria-hidden", "true");
  return banner;
}

async function afirmarSemBannerFixtures(page: Page) {
  await expect(page.getByTestId("f1-banner-fixtures")).toHaveCount(0);
  await expect(preview(page)).not.toContainText(TEXTO_DO_BANNER);
}

async function medirBanner(page: Page) {
  return page.evaluate((textoEsperado) => {
    const el = document.querySelector<HTMLElement>('[data-testid="f1-banner-fixtures"]');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const folha = getComputedStyle(el);
    const span = el.querySelector<HTMLElement>("span");
    const svg = el.querySelector<SVGElement>("svg");
    let ancestral = el.parentElement;
    let fundoAncestral = "rgb(255, 255, 255)";
    while (ancestral) {
      const c = getComputedStyle(ancestral).backgroundColor;
      if (c && c !== "transparent" && c !== "rgba(0, 0, 0, 0)") {
        fundoAncestral = c;
        break;
      }
      ancestral = ancestral.parentElement;
    }
    return {
      texto: (el.textContent ?? "").trim(),
      textoEsperado,
      fundo: folha.backgroundColor,
      fundoAncestral,
      corTexto: span ? getComputedStyle(span).color : null,
      corIcone: svg ? getComputedStyle(svg).color : null,
      corBorda: folha.borderBottomColor,
      largura: Math.round(r.width),
      altura: Math.round(r.height),
      dentroDaViewport: r.left >= -0.5 && r.right <= window.innerWidth + 0.5,
      overflowInterno: el.scrollWidth > el.clientWidth + 1,
      fontSize: span ? getComputedStyle(span).fontSize : null,
    };
  }, TEXTO_DO_BANNER);
}

type Rgba = { r: number; g: number; b: number; a: number };
function lerRgba(valor: string | null): Rgba | null {
  if (!valor) return null;
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/.exec(valor);
  if (!m) return null;
  return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] === undefined ? 1 : Number(m[4]) };
}
function misturar(fg: Rgba, bg: Rgba): Rgba {
  const a = fg.a;
  return {
    r: fg.r * a + bg.r * (1 - a),
    g: fg.g * a + bg.g * (1 - a),
    b: fg.b * a + bg.b * (1 - a),
    a: 1,
  };
}
function luminancia(c: Rgba): number {
  const f = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
}
function razaoDeContraste(a: Rgba, b: Rgba): number {
  const la = luminancia(a);
  const lb = luminancia(b);
  return Number(((Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)).toFixed(2));
}

function medirContrasteDoBanner(medida: NonNullable<Awaited<ReturnType<typeof medirBanner>>>) {
  const fundoAncestral = lerRgba(medida.fundoAncestral);
  const fundo = lerRgba(medida.fundo);
  const texto = lerRgba(medida.corTexto);
  const icone = lerRgba(medida.corIcone);
  const borda = lerRgba(medida.corBorda);
  if (!fundoAncestral || !fundo || !texto || !icone || !borda) {
    throw new Error(`não foi possível ler as cores do banner: ${JSON.stringify(medida)}`);
  }
  const fundoEfetivo = fundo.a < 1 ? misturar(fundo, fundoAncestral) : fundo;
  return {
    fundoEfetivo: `rgb(${Math.round(fundoEfetivo.r)}, ${Math.round(fundoEfetivo.g)}, ${Math.round(fundoEfetivo.b)})`,
    texto: razaoDeContraste(texto, fundoEfetivo),
    icone: razaoDeContraste(icone, fundoEfetivo),
    borda: razaoDeContraste(borda, fundoAncestral),
  };
}

async function setupRoutesApiParaEstado(page: Page, kind: "delay" | "500" | "422", delayMs = 900) {
  const padrao = "**/api/v1/shipments/mapa*";
  if (kind === "delay") {
    await page.route(padrao, async (route) => {
      await new Promise((r) => setTimeout(r, delayMs));
      try {
        await route.continue();
      } catch {
        // A navegação seguinte pode já ter descartado a requisição atrasada.
      }
    });
  } else if (kind === "500") {
    await page.route(padrao, async (route) => {
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "internal_error", message: "stack sensível do servidor" } }),
      });
    });
  } else {
    await page.route(padrao, async (route) => {
      await route.fulfill({
        status: 422,
        contentType: "application/json",
        body: JSON.stringify({
          error: { code: "validation_failed", message: "A data inicial não pode ser depois da data final." },
        }),
      });
    });
  }
}

async function rolarAteTimelineVisivel(page: Page, detalhe: Locator) {
  await expect(detalhe.getByRole("heading", { name: "Linha do tempo" })).toBeVisible();
  await expect(detalhe.getByText("Carga atualizada").first()).toBeVisible({ timeout: 10_000 });
  await expect(detalhe.getByText("Pedido separado").first()).toBeVisible();
  await detalhe.locator("section[aria-labelledby^='f1-timeline-']").evaluate((sec) => {
    sec.scrollIntoView({ block: "start" });
  });
  await page.waitForTimeout(300);
  const eventosRenderizados = (
    await detalhe.locator("section[aria-labelledby^='f1-timeline-'] ol > li").allInnerTexts()
  )
    .map((t) => t.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  expect(eventosRenderizados.length).toBeGreaterThanOrEqual(2);
  expect(eventosRenderizados.join(" | ")).toContain("Carga atualizada");
  expect(eventosRenderizados.join(" | ")).toContain("Pedido separado");
  expect(eventosRenderizados.join(" | ")).toContain("Montando → Em rota");
  expect(eventosRenderizados.join(" | ")).toContain("Motivo: Liberada para a rua após conferência");
  const alvos = await detalhe.evaluate((root) => {
    const scroller = root.querySelector<HTMLElement>('[aria-label^="Conteúdo dos detalhes"]');
    if (!scroller) return [];
    const sr = scroller.getBoundingClientRect();
    const textos = [
      "Linha do tempo",
      "Carga atualizada",
      "Pedido separado",
      "Montando → Em rota",
      "Motivo: Liberada para a rua após conferência",
    ];
    const nos = [...scroller.querySelectorAll<HTMLElement>("h3, p, li")];
    return textos.map((texto) => {
      const el = nos.find((n) => (n.textContent ?? "").includes(texto));
      if (!el) return { texto, presente: false, visivel: false };
      const r = el.getBoundingClientRect();
      return {
        texto,
        presente: true,
        visivel:
          r.top >= sr.top - 1 &&
          r.bottom <= sr.bottom + 1 &&
          r.top >= -1 &&
          r.bottom <= window.innerHeight + 1,
      };
    });
  });
  for (const alvo of alvos) {
    expect(alvo.presente, `timeline presente: ${alvo.texto}`).toBe(true);
    expect(alvo.visivel, `timeline visível na captura: ${alvo.texto}`).toBe(true);
  }
  return { eventosRenderizados, textosVisiveis: alvos.map((a) => a.texto) };
}

async function esperarApiCarregada(page: Page) {
  await expect(preview(page)).toHaveAttribute("data-fonte", "api");
  await expect(preview(page)).not.toHaveAttribute("data-f1-estado", "carregando");
  await expect(page.locator('[data-f1-estado="carregando"]')).toHaveCount(0, { timeout: 20_000 });
  await expect
    .poll(async () => Number((await preview(page).getAttribute("data-f1-total")) ?? 0), { timeout: 20_000 })
    .toBeGreaterThan(0);
  await esperarMapa(page);
}


async function loginAdmin(page: Page, context: import("@playwright/test").BrowserContext) {
  await context.addCookies([
    { name: "sidebar_collapsed", value: "0", domain: "localhost", path: "/" },
  ]);
  await loginComoAdmin(page, lerCreds());
}

function criarColetor() {
  const out: {
    capturas: string[];
    estados: Record<string, unknown>;
    axe: Record<string, unknown>;
    axeCompleto: Record<string, unknown>;
  } = { capturas: [], estados: {}, axe: {}, axeCompleto: {} };
  const capture = async (page: Page, nome: string) => {
    await page.screenshot({ path: path.join(EVIDENCE, `${nome}.png`), fullPage: false });
    out.capturas.push(nome);
  };
  const axe = async (page: Page, nome: string) => {
    const result = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    out.axe[nome] = result.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      nodes: v.nodes.length,
      targets: v.nodes.slice(0, 3).map((n) => n.target),
    }));
    expect(
      result.violations,
      `axe ${nome}: ${result.violations.map((v) => `${v.id} (${v.nodes.length})`).join(", ")}`,
    ).toEqual([]);
  };
  const axeCompleto = async (page: Page, nome: string) => {
    // Régua padrão do axe (inclui best-practices além do WCAG 2.0/2.1/2.2 AA).
    const result = await new AxeBuilder({ page }).analyze();
    out.axeCompleto[nome] = result.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      nodes: v.nodes.length,
      targets: v.nodes.slice(0, 3).map((n) => n.target),
    }));
    expect(
      result.violations,
      `axe completo ${nome}: ${result.violations.map((v) => `${v.id} (${v.nodes.length})`).join(", ")}`,
    ).toEqual([]);
  };
  return { out, capture, axe, axeCompleto };
}

const medirDesktop = (page: Page) =>
  page.evaluate(() => {
    const rect = (el: Element | null) => (el ? el.getBoundingClientRect() : null);
    const inter = (a: DOMRect | null, b: DOMRect | null) => {
      if (!a || !b) return null;
      return Math.round(
        Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
          Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)),
      );
    };
    const sidebar = document.querySelector('aside[data-slot="sidebar"]');
    const prev = document.querySelector('[data-f1-preview="true"]');
    const q = document.querySelector('[data-f1-fila="true"]');
    const mapa = document.querySelector('[data-f1-mapa-area="true"]');
    const drawer = document.querySelector('[data-f1-detalhe-desktop="true"]');
    const controles = document.querySelector('[role="group"][aria-label="Controles do mapa"]');
    const atrib = document.querySelector('[data-f1-atribuicao="true"]');
    const selPin = document.querySelector('[data-pino][data-selecionado="true"]');
    const rSide = rect(sidebar);
    const rPrev = rect(prev);
    const rFila = rect(q);
    const rMapa = rect(mapa);
    const rDrawer = rect(drawer);
    const rAtrib = rect(atrib);
    const rControles = rect(controles);
    const rPin = rect(selPin);
    const util = window.innerWidth - (rSide?.width ?? 0);
    const botoes = [...document.querySelectorAll<HTMLElement>("[data-f1-preview] button")].filter((el) => {
      const b = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return b.width > 0 && b.height > 0 && s.visibility !== "hidden" && s.display !== "none";
    });
    return {
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      sidebarWidth: Math.round(rSide?.width ?? 0),
      usableWidth: Math.round(util),
      previewTop: Math.round(rPrev?.top ?? 0),
      previewWidth: Math.round(rPrev?.width ?? 0),
      previewScrollWidth: prev?.scrollWidth ?? 0,
      previewClientWidth: prev?.clientWidth ?? 0,
      filaWidth: Math.round(rFila?.width ?? 0),
      mapWidth: Math.round(rMapa?.width ?? 0),
      mapHeight: Math.round(rMapa?.height ?? 0),
      mapTop: Math.round(rMapa?.top ?? 0),
      mapBottom: Math.round(rMapa?.bottom ?? 0),
      mapRatio: rMapa ? Number((rMapa.width / util).toFixed(3)) : null,
      mapAlturaAteDobra: rMapa ? rMapa.bottom <= window.innerHeight + 1 : false,
      drawerWidth: Math.round(rDrawer?.width ?? 0),
      drawerLeft: rDrawer ? Math.round(rDrawer.left) : null,
      mapRight: rMapa ? Math.round(rMapa.right) : null,
      drawerColunaTerceira: rDrawer && rMapa ? rDrawer.left >= rMapa.right - 1 : null,
      overflowX:
        document.documentElement.scrollWidth > window.innerWidth + 1 ||
        document.body.scrollWidth > window.innerWidth + 1 ||
        (prev ? prev.scrollWidth > prev.clientWidth + 1 : false),
      bodyScrollWidth: document.body.scrollWidth,
      atribuicao: rAtrib
        ? {
            top: Math.round(rAtrib.top),
            bottom: Math.round(rAtrib.bottom),
            left: Math.round(rAtrib.left),
            right: Math.round(rAtrib.right),
          }
        : null,
      sobreposicaoAtribuicao: {
        fila: inter(rAtrib, rFila),
        drawer: inter(rAtrib, rDrawer),
        controles: inter(rAtrib, rControles),
        pinSelecionado: inter(rAtrib, rPin),
      },
      pinSelecionado: selPin
        ? {
            texto: selPin.getAttribute("aria-label"),
            dentroMapa:
              rMapa && rPin
                ? rPin.left >= rMapa.left - 1 &&
                  rPin.right <= rMapa.right + 1 &&
                  rPin.top >= rMapa.top - 1 &&
                  rPin.bottom <= rMapa.bottom + 1
                : null,
            sobreDrawer: inter(rPin, rDrawer),
            sobreControles: inter(rPin, rControles),
          }
        : null,
      motoristas: document.querySelectorAll('[data-marcador="motorista"]').length,
      pinos: document.querySelectorAll('[data-pino]').length,
      grupos: document.querySelectorAll('[data-marcador="grupo"]').length,
      focoTag: document.activeElement?.tagName ?? null,
      focoTexto: (document.activeElement?.textContent ?? "").trim().slice(0, 80),
      focoCarga: document.activeElement?.getAttribute("data-f1-carga-numero") ?? null,
      focoLabel: document.activeElement?.getAttribute("aria-label") ?? null,
      minBotaoW: Math.round(Math.min(...botoes.map((b) => b.getBoundingClientRect().width))),
      minBotaoH: Math.round(Math.min(...botoes.map((b) => b.getBoundingClientRect().height))),
      htmlHeight: document.documentElement.scrollHeight,
    };
  });

const medirMobile = (page: Page) =>
  page.evaluate(() => {
    const rect = (el: Element | null) => (el ? el.getBoundingClientRect() : null);
    const prev = document.querySelector('[data-f1-preview="true"]');
    const mapa = document.querySelector('[data-f1-mapa-area="true"]');
    const sheet =
      document.querySelector('[data-f1-sheet="recolhido"]') ??
      document.querySelector('[data-f1-detalhe-mobile="true"]');
    const atrib = document.querySelector('[data-f1-atribuicao="true"]');
    const dock = document.querySelector('nav[aria-label="Navegação rápida"]');
    const rMapa = rect(mapa);
    const rSheet = rect(sheet);
    const rAtrib = rect(atrib);
    const rDock = rect(dock);
    const rPrev = rect(prev);
    const botoes = [...document.querySelectorAll<HTMLElement>("[data-f1-preview] button")].filter((el) => {
      const b = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return b.width > 0 && b.height > 0 && s.visibility !== "hidden" && s.display !== "none";
    });
    const mapVisivel = Boolean(rMapa && rMapa.width > 0 && rMapa.height > 0);
    return {
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      mapVisivel,
      mapWidth: Math.round(rMapa?.width ?? 0),
      mapHeight: Math.round(rMapa?.height ?? 0),
      mapTop: Math.round(rMapa?.top ?? 0),
      mapBottom: Math.round(rMapa?.bottom ?? 0),
      sheetHeight: Math.round(rSheet?.height ?? 0),
      sheetTop: Math.round(rSheet?.top ?? 0),
      sheetBottom: Math.round(rSheet?.bottom ?? 0),
      sheetRatio: rSheet ? Number((rSheet.height / window.innerHeight).toFixed(3)) : null,
      mapRatioAltura: mapVisivel && rMapa ? Number((rMapa.height / window.innerHeight).toFixed(3)) : 0,
      dockTop: rDock ? Math.round(rDock.top) : null,
      sheetAcimaDoDock: rSheet && rDock ? rSheet.bottom <= rDock.top + 1.5 : null,
      atribuicaoVisivel: Boolean(
        mapVisivel &&
          rAtrib &&
          rMapa &&
          rAtrib.width > 0 &&
          rAtrib.height > 0 &&
          rAtrib.top >= rMapa.top &&
          rAtrib.bottom <= rMapa.bottom + 1 &&
          (!rSheet || rAtrib.bottom <= rSheet.top + 1),
      ),
      overflowX:
        document.documentElement.scrollWidth > window.innerWidth + 1 ||
        document.body.scrollWidth > window.innerWidth + 1 ||
        (prev ? prev.scrollWidth > prev.clientWidth + 1 : false),
      bodyScrollWidth: document.body.scrollWidth,
      minBotaoW: Math.round(Math.min(...botoes.map((b) => b.getBoundingClientRect().width))),
      minBotaoH: Math.round(Math.min(...botoes.map((b) => b.getBoundingClientRect().height))),
      focoTag: document.activeElement?.tagName ?? null,
      focoCarga: document.activeElement?.getAttribute("data-f1-carga-numero") ?? null,
      focoTexto: (document.activeElement?.textContent ?? "").trim().slice(0, 80),
    };
  });

test("desktop: 1440/1280, geometria, drawer em coluna, timeline, foco, axe e capturas", async ({
  page,
  context,
}) => {
  const { out, capture, axe, axeCompleto } = criarColetor();
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginAdmin(page, context);
  await page.goto(`${PREVIEW}?fonte=fixtures&mapa=osm`);
  await esperarDados(page);
  await esperarMapa(page);
  await setTheme(page, "light");

  // Estado inicial: fila + mapa, sem drawer; 2 motoristas, carga 103 sem posição.
  const m1440Fechado = await medirDesktop(page);
  out.estados["1440-claro-fechado"] = m1440Fechado;
  expect(m1440Fechado.mapRatio).toBeGreaterThanOrEqual(0.6);
  expect(m1440Fechado.mapAlturaAteDobra).toBe(true);
  expect(m1440Fechado.overflowX).toBe(false);
  expect(m1440Fechado.motoristas).toBe(2);
  expect(m1440Fechado.sobreposicaoAtribuicao).toMatchObject({
    fila: 0,
    drawer: null,
    controles: 0,
    pinSelecionado: null,
  });
  expect(m1440Fechado.minBotaoW).toBeGreaterThanOrEqual(24);
  expect(m1440Fechado.minBotaoH).toBeGreaterThanOrEqual(24);
  await expect(preview(page)).toHaveAttribute("data-f1-total", "4");
  const alturasCards = await fila(page)
    .locator("[data-f1-carga-id]")
    .evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().height)));
  expect(Math.min(...alturasCards), `alturas dos cartões: ${alturasCards.join(",")}`).toBeGreaterThanOrEqual(56);
  out.estados["1440-claro-cards"] = { alturas: alturasCards };
  await expect(card(page, 103)).toContainText("Sem sinal · nenhuma posição recebida");
  await expect(card(page, 104)).toContainText("Na doca · sem rastreio");
  await expect(page.getByTestId("f1-contagens")).toContainText("3 na rua · 1 na doca");
  await expect(page.getByTestId("f1-contagens")).toContainText("1 em atenção");
  await capture(page, "f1-1440-claro-fechado");
  await axe(page, "1440-claro-fechado");
  await axeCompleto(page, "1440-claro-fechado");
  // Em zoom regional (~11) a rota selecionada não vira borrão: fica oculta até ≥13.
  await expect(mapaBox(page)).toHaveAttribute("data-rota-visivel", "false");
  // Legenda e painel de filtros abertos: axe completo (best-practices) e captura.
  const botaoLegenda = page.getByRole("button", { name: "Camadas e legenda" });
  await botaoLegenda.click();
  await expect(page.locator("#f1-legenda")).toBeVisible();
  await capture(page, "f1-1440-claro-legenda");
  await axe(page, "1440-claro-legenda");
  await axeCompleto(page, "1440-claro-legenda");
  await page.locator("#f1-legenda").getByRole("button", { name: "Fechar camadas e legenda" }).click();
  await expect(page.locator("#f1-legenda")).toHaveCount(0);
  await fila(page).getByRole("button", { name: /Filtros/ }).click();
  await expect(page.locator("#f1-filtros")).toBeVisible();
  await capture(page, "f1-1440-claro-filtros");
  await axe(page, "1440-claro-filtros");
  await axeCompleto(page, "1440-claro-filtros");
  await page.locator("#f1-filtros").getByRole("button", { name: "Fechar" }).click();
  await expect(page.locator("#f1-filtros")).toHaveCount(0);

  // Abre drawer pela linha: terceira coluna, mapa redimensiona (ResizeObserver),
  // foco no título, timeline real com lacuna/auditoria/estado/comprovante.
  await card(page, 101).click();
  const drawer = page.locator('[data-f1-detalhe-desktop="true"]');
  await expect(drawer).toBeVisible();
  await expect(mapaBox(page)).toHaveAttribute("data-rota-visivel", "true", { timeout: 5_000 });
  await expect(card(page, 101)).toHaveAttribute("aria-expanded", "true");
  await expect(card(page, 101)).toHaveAttribute("aria-controls", /f1-detalhe-desktop/);
  await expect(page.getByRole("region", { name: /Ana Ferreira/ })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => ({ tag: document.activeElement?.tagName, text: (document.activeElement?.textContent ?? "").trim() })))
    .toMatchObject({ tag: "H2" });
  const primeiraParadaDrawer = drawer.locator("ul").first().locator("button").first();
  const medidaParada = await primeiraParadaDrawer.evaluate((el) => ({
    altura: Math.round(el.getBoundingClientRect().height),
    clientHeight: el.clientHeight,
    scrollHeight: el.scrollHeight,
  }));
  expect(medidaParada.altura, "parada do drawer ≥44 px no desktop").toBeGreaterThanOrEqual(44);
  expect(medidaParada.scrollHeight, "parada do drawer sem transbordo").toBeLessThanOrEqual(
    medidaParada.clientHeight + 1,
  );
  out.estados["1440-claro-drawer-parada"] = medidaParada;
  await expect(drawer.getByText("Publicação não registrada (F1)")).toBeVisible();
  await expect(drawer.getByText("Confirmada pelo motorista: v3")).toBeVisible();
  await expect(drawer.getByRole("heading", { name: "Linha do tempo" })).toBeVisible();
  await expect(drawer.getByText("Carga criada").first()).toBeVisible({ timeout: 8_000 });
  await expect(drawer.getByText("Sem eventos registrados neste período")).toBeVisible();
  await expect(drawer.getByText("Comprovante registrado").first()).toBeVisible();
  await expect(drawer.getByText(/Coordenada/).first()).toBeVisible();
  await expect(drawer.getByText("Auditoria").first()).toBeVisible();
  await expect(drawer.getByText("Evento técnico").first()).toBeVisible();
  await expect(drawer.getByText("Estado atual").first()).toBeVisible();

  const m1440Aberto = await medirDesktop(page);
  out.estados["1440-claro-drawer"] = m1440Aberto;
  expect(m1440Aberto.drawerWidth).toBe(328);
  expect(m1440Aberto.drawerColunaTerceira).toBe(true);
  expect(m1440Aberto.mapRatio).toBeGreaterThanOrEqual(0.4);
  expect(m1440Aberto.mapWidth).toBeLessThan(m1440Fechado.mapWidth);
  expect(m1440Aberto.overflowX).toBe(false);
  expect(m1440Aberto.sobreposicaoAtribuicao).toMatchObject({ fila: 0, drawer: 0, controles: 0, pinSelecionado: null });
  await capture(page, "f1-1440-claro-drawer");
  await axe(page, "1440-claro-drawer");

  // Seleciona uma parada da carga: pino destacado, dentro do mapa, sem
  // sobreposição com drawer/atribuição/controles.
  await drawer.getByRole("button", { name: /Mercado Bom Dia/ }).click();
  await expect(page.locator('[data-pino][data-selecionado="true"]')).toHaveCount(1);
  await expect
    .poll(() => page.locator('[data-pino][data-selecionado="true"]').getAttribute("aria-label"))
    .toContain("Mercado Bom Dia");
  // O foco da parada anima o mapa (easeTo ~350 ms): espera assentar antes de
  // medir a posição final — medir no primeiro frame pegaria o pino a caminho.
  await page.waitForTimeout(600);
  const m1440Pin = await medirDesktop(page);
  out.estados["1440-claro-drawer-pino"] = m1440Pin;
  expect(m1440Pin.pinSelecionado).toMatchObject({ dentroMapa: true, sobreDrawer: 0, sobreControles: 0 });
  expect(m1440Pin.sobreposicaoAtribuicao.pinSelecionado).toBe(0);
  await capture(page, "f1-1440-claro-pino");
  await axe(page, "1440-claro-drawer-pino");

  // Esc fecha e devolve o foco ao gatilho (linha 101); mapa volta à largura.
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("data-f1-carga-numero"))).toBe("101");
  await expect.poll(async () => (await medirDesktop(page)).mapWidth).toBe(m1440Fechado.mapWidth);

  // Tema escuro (fechado + drawer) e axe.
  await setTheme(page, "dark");
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--map-bg").trim()))
    .toBe("#17191b");
  const m1440Escuro = await medirDesktop(page);
  out.estados["1440-escuro-fechado"] = m1440Escuro;
  expect(m1440Escuro.overflowX).toBe(false);
  expect(m1440Escuro.mapRatio).toBeGreaterThanOrEqual(0.6);
  await capture(page, "f1-1440-escuro-fechado");
  await axe(page, "1440-escuro-fechado");
  await card(page, 102).click();
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole("heading", { name: "Linha do tempo" })).toBeVisible();
  await capture(page, "f1-1440-escuro-drawer");
  await axe(page, "1440-escuro-drawer");
  const m1440EscuroAberto = await medirDesktop(page);
  out.estados["1440-escuro-drawer"] = m1440EscuroAberto;
  expect(m1440EscuroAberto.mapRatio).toBeGreaterThanOrEqual(0.4);
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);

  // 1280×900: fecha ≥60%, abre ≥40% e drawer é terceira coluna.
  await page.setViewportSize({ width: 1280, height: 900 });
  await setTheme(page, "light");
  await page.waitForTimeout(250);
  const m1280Fechado = await medirDesktop(page);
  out.estados["1280-claro-fechado"] = m1280Fechado;
  const alturasCards1280 = await fila(page)
    .locator("[data-f1-carga-id]")
    .evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().height)));
  expect(Math.min(...alturasCards1280)).toBeGreaterThanOrEqual(56);
  out.estados["1280-claro-cards"] = { alturas: alturasCards1280 };
  expect(m1280Fechado.mapRatio).toBeGreaterThanOrEqual(0.6);
  expect(m1280Fechado.overflowX).toBe(false);
  await capture(page, "f1-1280-claro-fechado");
  await axe(page, "1280-claro-fechado");
  await card(page, 101).click();
  await expect(drawer).toBeVisible();
  const m1280Aberto = await medirDesktop(page);
  out.estados["1280-claro-drawer"] = m1280Aberto;
  expect(m1280Aberto.drawerColunaTerceira).toBe(true);
  expect(m1280Aberto.mapRatio).toBeGreaterThanOrEqual(0.4);
  expect(m1280Aberto.overflowX).toBe(false);
  await capture(page, "f1-1280-claro-drawer");
  await axe(page, "1280-claro-drawer");
  await page.keyboard.press("Escape");

  await setTheme(page, "dark");
  const m1280Escuro = await medirDesktop(page);
  out.estados["1280-escuro-fechado"] = m1280Escuro;
  await capture(page, "f1-1280-escuro-fechado");

  writeFileSync(path.join(EVIDENCE, "medicoes-desktop.json"), JSON.stringify(out, null, 2));
});

test("1100×900: abaixo de 1280 o detalhe vira sheet, fila/mapa visíveis, overflow 0 e axe 0", async ({
  page,
  context,
}) => {
  const { out, capture, axe } = criarColetor();
  await page.setViewportSize({ width: 1100, height: 900 });
  await loginAdmin(page, context);
  await page.goto(`${PREVIEW}?fonte=fixtures&mapa=osm`);
  await esperarDados(page);
  await esperarMapa(page);
  await setTheme(page, "light");
  await page.waitForTimeout(200);

  const medir = () =>
    page.evaluate(() => {
      const rect = (sel: string) => {
        const el = document.querySelector<HTMLElement>(sel);
        if (!el) return null;
        const s = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        if (s.display === "none" || s.visibility === "hidden" || r.width === 0) return null;
        return {
          left: Math.round(r.left),
          top: Math.round(r.top),
          width: Math.round(r.width),
          height: Math.round(r.height),
          right: Math.round(r.right),
          bottom: Math.round(r.bottom),
        };
      };
      const prev = document.querySelector('[data-f1-preview="true"]');
      const botoes = [...document.querySelectorAll<HTMLElement>("[data-f1-preview] button")].filter(
        (el) => {
          const b = el.getBoundingClientRect();
          const s = getComputedStyle(el);
          return b.width > 0 && b.height > 0 && s.visibility !== "hidden" && s.display !== "none";
        },
      );
      return {
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        preview: rect('[data-f1-preview="true"]'),
        mapa: rect('[data-f1-mapa-area="true"]'),
        fila: rect('[data-f1-fila="true"]'),
        sheetRecolhido: rect('[data-f1-sheet="recolhido"]'),
        detalheDesktop: rect('[data-f1-detalhe-desktop="true"]'),
        detalheMobile: rect('[data-f1-detalhe-mobile="true"]'),
        alternarVista: Boolean(document.querySelector("[data-f1-alternar-vista]")),
        overflowX:
          document.documentElement.scrollWidth > window.innerWidth + 1 ||
          document.body.scrollWidth > window.innerWidth + 1 ||
          (prev ? prev.scrollWidth > prev.clientWidth + 1 : false),
        minBotaoW: Math.round(Math.min(...botoes.map((b) => b.getBoundingClientRect().width))),
        minBotaoH: Math.round(Math.min(...botoes.map((b) => b.getBoundingClientRect().height))),
      };
    });

  // Abaixo de 1280 o layout é o de sheet: mapa + resumo recolhido; a fila fica na aba Lista.
  const inicial = await medir();
  out.estados["1100-claro-mapa"] = inicial;
  expect(inicial.mapa).not.toBeNull();
  expect(inicial.sheetRecolhido).not.toBeNull();
  expect(inicial.fila).toBeNull();
  expect(inicial.detalheDesktop).toBeNull();
  expect(inicial.alternarVista).toBe(true);
  expect(inicial.overflowX).toBe(false);
  expect(inicial.minBotaoW).toBeGreaterThanOrEqual(24);
  expect(inicial.minBotaoH).toBeGreaterThanOrEqual(24);
  await capture(page, "f1-1100-claro-mapa");
  await axe(page, "1100-claro-mapa");

  // Alternar para Lista mostra a fila e esconde o mapa (não há coluna lateral de 328 px).
  await page.locator("[data-f1-alternar-vista]").getByRole("button", { name: "Lista" }).click();
  await expect(fila(page)).toBeVisible();
  await expect(card(page, 101)).toBeVisible();
  const lista = await medir();
  out.estados["1100-claro-lista"] = lista;
  expect(lista.fila).not.toBeNull();
  expect(lista.mapa).toBeNull();
  expect(lista.overflowX).toBe(false);
  await capture(page, "f1-1100-claro-lista");
  await axe(page, "1100-claro-lista");

  // Abrir um pedido: detalhe é sheet (bloco inferior), não a coluna desktop.
  await card(page, 101).click();
  const detalheMobile = page.locator('[data-f1-detalhe-mobile="true"]');
  await expect(detalheMobile).toBeVisible();
  await expect(page.locator('[data-f1-detalhe-desktop="true"]')).toBeHidden();
  await expect(page.locator("[data-f1-alternar-vista]")).toHaveCount(0);
  await expect(detalheMobile.getByRole("heading", { name: "Linha do tempo" })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => ({ tag: document.activeElement?.tagName })))
    .toMatchObject({ tag: "H2" });
  const detalhe = await medir();
  out.estados["1100-claro-detalhe"] = detalhe;
  expect(detalhe.detalheDesktop).toBeNull();
  expect(detalhe.detalheMobile).not.toBeNull();
  expect(detalhe.detalheMobile!.width).toBeGreaterThan(600);
  expect(detalhe.detalheMobile!.width).toBeLessThanOrEqual(detalhe.preview!.width + 1);
  expect(detalhe.mapa).toBeNull();
  expect(detalhe.fila).toBeNull();
  expect(detalhe.overflowX).toBe(false);
  await capture(page, "f1-1100-claro-detalhe");
  await axe(page, "1100-claro-detalhe");

  // Esc fecha o sheet e devolve o foco à linha que abriu.
  await page.keyboard.press("Escape");
  await expect(detalheMobile).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.getAttribute("data-f1-carga-numero")))
    .toBe("101");
  await expect(fila(page)).toBeVisible();
  await expect(page.locator("[data-f1-alternar-vista]")).toHaveCount(1);

  // Escuro também sem overflow e com axe 0.
  await setTheme(page, "dark");
  await page.locator("[data-f1-alternar-vista]").getByRole("button", { name: "Mapa" }).click();
  await expect(page.locator('[data-f1-mapa-area="true"]')).toBeVisible();
  await expect(page.locator('[data-f1-sheet="recolhido"]')).toBeVisible();
  const escuro = await medir();
  out.estados["1100-escuro-mapa"] = escuro;
  expect(escuro.overflowX).toBe(false);
  await capture(page, "f1-1100-escuro-mapa");
  await axe(page, "1100-escuro-mapa");

  writeFileSync(path.join(EVIDENCE, "medicoes-1100.json"), JSON.stringify(out, null, 2));
});

test("mobile: 390×844 e 320×700, mapa/lista, sheet recolhido/expandido, foco, axe e capturas", async ({
  page,
  context,
}) => {
  const { out, capture, axe, axeCompleto } = criarColetor();
  await page.setViewportSize({ width: 390, height: 844 });
  await loginAdmin(page, context);
  await page.goto(`${PREVIEW}?fonte=fixtures&mapa=osm`);
  await esperarDados(page);
  await esperarMapa(page);
  await setTheme(page, "light");

  // Mapa em tela cheia + sheet recolhido ≤34% deixando ≥60% de mapa visível.
  const m390 = await medirMobile(page);
  out.estados["390-claro-recolhido"] = m390;
  expect(m390.sheetRatio).toBeLessThanOrEqual(0.34);
  expect(m390.mapRatioAltura).toBeGreaterThanOrEqual(0.6);
  expect(m390.mapVisivel).toBe(true);
  expect(m390.overflowX).toBe(false);
  expect(m390.atribuicaoVisivel).toBe(true);
  expect(m390.sheetAcimaDoDock).toBe(true);
  expect(m390.minBotaoW).toBeGreaterThanOrEqual(44);
  expect(m390.minBotaoH).toBeGreaterThanOrEqual(44);
  await expect(page.locator('[data-marcador="motorista"]')).toHaveCount(2);
  const sheet = page.locator('[data-f1-sheet="recolhido"]');
  await expect(sheet).toContainText("Carga 101");
  await expect(sheet).toContainText("Próxima:");
  const verDetalhes = sheet.getByRole("button", { name: "Ver detalhes" });
  await expect(verDetalhes).toContainText("Ver detalhes");
  await expect(verDetalhes).toHaveAttribute("aria-expanded", "false");
  await expect(verDetalhes).toHaveAttribute("aria-controls", "f1-detalhe-mobile");
  await capture(page, "f1-390-claro-mapa");
  await axe(page, "390-claro-mapa");
  await axeCompleto(page, "390-claro-mapa");
  // Legenda aberta no mobile: símbolo + palavra + axe completo.
  await page.getByRole("button", { name: "Camadas e legenda" }).click();
  await expect(page.locator("#f1-legenda")).toBeVisible();
  await capture(page, "f1-390-claro-legenda");
  await axe(page, "390-claro-legenda");
  await axeCompleto(page, "390-claro-legenda");
  await page.locator("#f1-legenda").getByRole("button", { name: "Fechar camadas e legenda" }).click();
  await expect(page.locator("#f1-legenda")).toHaveCount(0);

  // Alternância acessível Mapa/Lista (44 px) e Lista preserva a seleção.
  const alternar = page.locator("[data-f1-alternar-vista]");
  await alternar.getByRole("button", { name: "Lista" }).click();
  await expect(fila(page)).toBeVisible();
  await expect(card(page, 101)).toBeVisible();
  const m390Lista = await medirMobile(page);
  out.estados["390-claro-lista"] = m390Lista;
  expect(m390Lista.mapVisivel).toBe(false);
  expect(m390Lista.atribuicaoVisivel).toBe(false);
  expect(m390Lista.overflowX).toBe(false);
  expect(m390Lista.minBotaoW).toBeGreaterThanOrEqual(44);
  expect(m390Lista.minBotaoH).toBeGreaterThanOrEqual(44);
  await capture(page, "f1-390-claro-lista");
  await axe(page, "390-claro-lista");

  // Linha -> sheet expandido (rolagem única, cabeçalho fixo), foco no título,
  // Esc fecha e devolve foco ao gatilho (a linha continua montada na Lista).
  await expect(card(page, 103)).toHaveAttribute("aria-expanded", "false");
  await card(page, 103).click();
  const detalheMobile = page.locator('[data-f1-detalhe-mobile="true"]');
  await expect(detalheMobile).toBeVisible();
  // P5: com o detalhe aberto o alternador some (não fica controle mentiroso
  // pressionado sem a vista correspondente).
  await expect(page.locator("[data-f1-alternar-vista]")).toHaveCount(0);
  await expect(card(page, 103)).toHaveAttribute("aria-expanded", "true");
  await expect(card(page, 103)).toHaveAttribute("aria-controls", /f1-detalhe-mobile/);
  const regiaoDetalhe = page.getByRole("region", { name: /Carla Mendes/ });
  await expect(regiaoDetalhe).toBeVisible();
  await expect(regiaoDetalhe).not.toHaveAttribute("aria-modal");
  await expect
    .poll(() => page.evaluate(() => ({ tag: document.activeElement?.tagName, text: (document.activeElement?.textContent ?? "").trim() })))
    .toMatchObject({ tag: "H2" });
  // Painel não modal: Shift+Tab a partir do título sai do painel (sem armadilha
  // quebrada) e Tab a partir do título alcança o fechar.
  await page.keyboard.press("Shift+Tab");
  const saiuDoPainel = await page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    return el !== null && el.closest('[data-f1-detalhe-mobile="true"]') === null;
  });
  expect(saiuDoPainel).toBe(true);
  await detalheMobile.locator("h2[tabindex]").focus();
  await page.keyboard.press("Tab");
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.getAttribute("aria-label")))
    .toBe("Fechar detalhes");
  await expect(detalheMobile.getByText("Sem eventos registrados neste período")).toBeVisible();
  await expect(detalheMobile.getByText("Carga 103", { exact: false }).first()).toBeVisible();
  const m390Exp = await medirMobile(page);
  out.estados["390-claro-detalhe"] = m390Exp;
  expect(m390Exp.mapVisivel).toBe(false);
  expect(m390Exp.atribuicaoVisivel).toBe(false);
  expect(m390Exp.overflowX).toBe(false);
  await capture(page, "f1-390-claro-detalhe");
  await axe(page, "390-claro-detalhe");
  await axeCompleto(page, "390-claro-detalhe");
  await page.keyboard.press("Escape");
  await expect(detalheMobile).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("data-f1-carga-numero"))).toBe("103");
  await expect(card(page, 103)).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator("[data-f1-alternar-vista]")).toHaveCount(1);
  await expect(page.locator("[data-f1-alternar-vista]").getByRole("button", { name: "Lista" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("[data-f1-alternar-vista]").getByRole("button", { name: "Mapa" })).toHaveAttribute("aria-pressed", "false");

  // Escuro: mapa, lista e detalhe.
  await setTheme(page, "dark");
  await alternar.getByRole("button", { name: "Mapa" }).click();
  await expect(sheet).toBeVisible();
  await expect(page.locator('[data-f1-mapa-area="true"]')).toBeVisible();
  await capture(page, "f1-390-escuro-mapa");
  await axe(page, "390-escuro-mapa");
  await sheet.getByRole("button", { name: "Ver detalhes" }).click();
  await expect(detalheMobile).toBeVisible();
  await expect(page.locator('[data-f1-mapa-area="true"]')).toBeHidden();
  await expect(page.locator("[data-f1-alternar-vista]")).toHaveCount(0);
  await capture(page, "f1-390-escuro-detalhe");
  await axe(page, "390-escuro-detalhe");
  await page.keyboard.press("Escape");
  await expect(detalheMobile).toHaveCount(0);
  await expect(page.locator('[data-f1-mapa-area="true"]')).toBeVisible();
  await expect(page.locator("[data-f1-alternar-vista]").getByRole("button", { name: "Mapa" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("[data-f1-alternar-vista]").getByRole("button", { name: "Lista" })).toHaveAttribute("aria-pressed", "false");

  // 320×700: reflow sem rolagem horizontal no mapa, na lista e no detalhe.
  await page.setViewportSize({ width: 320, height: 700 });
  await setTheme(page, "light");
  await page.waitForTimeout(200);
  await page.locator("[data-f1-alternar-vista]").getByRole("button", { name: "Mapa" }).click();
  const m320Mapa = await medirMobile(page);
  out.estados["320-claro-mapa"] = m320Mapa;
  expect(m320Mapa.mapVisivel).toBe(true);
  expect(m320Mapa.atribuicaoVisivel).toBe(true);
  expect(m320Mapa.overflowX).toBe(false);
  expect(m320Mapa.minBotaoW).toBeGreaterThanOrEqual(44);
  expect(m320Mapa.minBotaoH).toBeGreaterThanOrEqual(44);
  await expect(mapaBox(page)).toHaveAttribute("data-mapa-pronto", "true");
  await capture(page, "f1-320-claro-mapa");
  await page.locator('[data-f1-sheet="recolhido"]').getByRole("button", { name: "Ver detalhes" }).click();
  await expect(detalheMobile).toBeVisible();
  await expect(page.locator('[data-f1-mapa-area="true"]')).toBeHidden();
  await expect(page.locator("[data-f1-alternar-vista]")).toHaveCount(0);
  const m320Detalhe = await medirMobile(page);
  out.estados["320-claro-detalhe"] = m320Detalhe;
  expect(m320Detalhe.mapVisivel).toBe(false);
  expect(m320Detalhe.atribuicaoVisivel).toBe(false);
  expect(m320Detalhe.sheetHeight).toBeGreaterThan(400);
  expect(m320Detalhe.overflowX).toBe(false);
  await capture(page, "f1-320-claro-detalhe");
  await axe(page, "320-claro-detalhe");
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-f1-alternar-vista]")).toHaveCount(1);
  await expect(page.locator("[data-f1-alternar-vista]").getByRole("button", { name: "Mapa" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('[data-f1-mapa-area="true"]')).toBeVisible();
  await page.locator("[data-f1-alternar-vista]").getByRole("button", { name: "Lista" }).click();
  const m320Lista = await medirMobile(page);
  out.estados["320-claro-lista"] = m320Lista;
  expect(m320Lista.overflowX).toBe(false);
  await capture(page, "f1-320-claro-lista");

  writeFileSync(path.join(EVIDENCE, "medicoes-mobile.json"), JSON.stringify(out, null, 2));
});

test("estados honestos (carregando/erro/vazio/filtro) e massa de 250 cargas", async ({
  page,
  context,
}) => {
  const { out, capture, axe } = criarColetor();
  await loginAdmin(page, context);

  const combos: Array<{ sufixo: string; width: number; height: number; theme: "light" | "dark" }> = [
    { sufixo: "1440-claro", width: 1440, height: 900, theme: "light" },
    { sufixo: "1440-escuro", width: 1440, height: 900, theme: "dark" },
    { sufixo: "390-claro", width: 390, height: 844, theme: "light" },
    { sufixo: "390-escuro", width: 390, height: 844, theme: "dark" },
  ];

  for (const combo of combos) {
    await page.setViewportSize({ width: combo.width, height: combo.height });
    // Carregando: esqueleto com forma; nunca "Nenhuma carga".
    await page.goto(`${PREVIEW}?fonte=fixtures&mapa=osm&f1=carregando&atraso=5000`);
    await expect(page.locator('[data-f1-estado="carregando"]')).toBeVisible();
    await setTheme(page, combo.theme);
    out.estados[`${combo.sufixo}-tema-carregando`] = await afirmarTema(page, combo.theme);
    await expect(preview(page).getByText("Carregando o mapa…")).toBeVisible();
    await expect(preview(page)).not.toContainText("Nenhuma carga");
    await capture(page, `f1-${combo.sufixo}-carregando`);
    await axe(page, `${combo.sufixo}-carregando`);

    // Erro: título próprio + Tentar novamente; nunca vazio; retry recupera.
    await page.goto(`${PREVIEW}?fonte=fixtures&mapa=osm&f1=erro`);
    await expect(page.locator('[data-f1-estado="erro"]')).toBeVisible();
    await setTheme(page, combo.theme);
    out.estados[`${combo.sufixo}-tema-erro`] = await afirmarTema(page, combo.theme);
    const erroBox = page.locator('[data-f1-estado="erro"]');
    await expect(erroBox.getByRole("heading", { name: "Não foi possível carregar as cargas" })).toBeVisible();
    await expect(erroBox).not.toContainText("Nenhuma carga");
    await capture(page, `f1-${combo.sufixo}-erro`);
    await axe(page, `${combo.sufixo}-erro`);
    if (combo.sufixo === "1440-claro") {
      await erroBox.getByRole("button", { name: "Tentar novamente" }).click();
      await esperarDados(page);
      await expect(card(page, 101)).toBeVisible();
    }

    // Vazio legítimo: distinto de falha.
    await page.goto(`${PREVIEW}?fonte=fixtures&mapa=osm&f1=vazio`);
    await esperarDados(page, 0);
    await setTheme(page, combo.theme);
    out.estados[`${combo.sufixo}-tema-vazio`] = await afirmarTema(page, combo.theme);
    await expect(preview(page)).not.toContainText("Não foi possível carregar");
    await esperarMapa(page);
    if (combo.width < 1024) {
      await expect(page.locator('[data-f1-sheet="recolhido"]').getByText("Nenhuma carga na rua agora")).toBeVisible();
      await capture(page, `f1-${combo.sufixo}-vazio`);
      await page.locator("[data-f1-alternar-vista]").getByRole("button", { name: "Lista" }).click();
    }
    await expect(page.locator('[data-f1-vazio="legitimo"]')).toBeVisible();
    await expect(page.locator('[data-f1-vazio="legitimo"]')).toContainText("Nenhuma carga na rua agora");
    if (combo.width >= 1024) await capture(page, `f1-${combo.sufixo}-vazio`);
    await axe(page, `${combo.sufixo}-vazio`);

    // Filtro sem resultado: "Limpar filtros" devolve a lista.
    await page.goto(`${PREVIEW}?fonte=fixtures&mapa=osm&f1=filtro-vazio`);
    await esperarDados(page, 0);
    await setTheme(page, combo.theme);
    out.estados[`${combo.sufixo}-tema-filtro-vazio`] = await afirmarTema(page, combo.theme);
    await esperarMapa(page);
    if (combo.width < 1024) {
      await expect(page.locator('[data-f1-sheet="recolhido"]').getByText("Nenhuma carga encontrada com esses filtros")).toBeVisible();
      await capture(page, `f1-${combo.sufixo}-filtro-vazio`);
      await page.locator("[data-f1-alternar-vista]").getByRole("button", { name: "Lista" }).click();
    }
    const vazioFiltro = page.locator('[data-f1-vazio="filtro"]');
    await expect(vazioFiltro).toBeVisible();
    await expect(vazioFiltro).toContainText("Nenhuma carga encontrada com esses filtros");
    if (combo.width >= 1024) await capture(page, `f1-${combo.sufixo}-filtro-vazio`);
    await axe(page, `${combo.sufixo}-filtro-vazio`);
    if (combo.sufixo === "1440-claro") {
      await vazioFiltro.getByRole("button", { name: "Limpar filtros" }).click();
      await esperarDados(page, 4);
      await expect(card(page, 101)).toBeVisible();
    }
  }

  // ── "Sem sinal há X min" com idade real (carga 102: última posição há 30 min)
  for (const combo of combos) {
    await page.setViewportSize({ width: combo.width, height: combo.height });
    await page.goto(`${PREVIEW}?fonte=fixtures&mapa=osm`);
    await esperarDados(page);
    await esperarMapa(page);
    await setTheme(page, combo.theme);
    await afirmarTema(page, combo.theme);
    if (combo.width < 1024) {
      await page.locator("[data-f1-alternar-vista]").getByRole("button", { name: "Lista" }).click();
      await expect(card(page, 102)).toBeVisible();
    }
    await expect(card(page, 102)).toContainText(/Sem sinal há 3\d min/);
    await expect(
      page.locator('[data-motorista-carga-id="c1020000-0000-4000-8000-000000000102"]'),
    ).toHaveAttribute("data-sem-sinal", "true");
    await card(page, 102).click();
    const detalheSemSinal =
      combo.width < 1024
        ? page.locator('[data-f1-detalhe-mobile="true"]')
        : page.locator('[data-f1-detalhe-desktop="true"]');
    await expect(detalheSemSinal).toBeVisible();
    await expect(detalheSemSinal.getByText(/Sem sinal há 3\d min/).first()).toBeVisible();
    await expect(detalheSemSinal.getByText(/Última posição às/).first()).toBeVisible();
    await capture(page, `f1-${combo.sufixo}-sem-sinal`);
    await axe(page, `${combo.sufixo}-sem-sinal`);
    await page.keyboard.press("Escape");
    await expect(detalheSemSinal).toHaveCount(0);
  }

  // ── Massa de 250 cargas (F1.4 / F1.QA6) ──────────────────────────────────
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${PREVIEW}?fonte=fixtures&mapa=osm&conjunto=250`);
  await esperarDados(page, 250);
  await esperarMapa(page);
  await setTheme(page, "light");
  await expect(page.getByTestId("f1-contagens")).toContainText("250 cargas ativas · 200 no mapa");
  const listaCards = fila(page).locator("[data-f1-carga-id]");
  await expect(listaCards).toHaveCount(20);
  const idsPagina1 = await listaCards.evaluateAll((els) =>
    els.map((el) => el.getAttribute("data-f1-carga-id") ?? ""),
  );
  await expect(fila(page).getByText("Mostrando 1–20 de 250")).toBeVisible();
  await capture(page, "f1-1440-massa-pagina1");
  await fila(page).getByRole("button", { name: "Próxima página" }).click();
  await expect(fila(page).getByText("Mostrando 21–40 de 250")).toBeVisible();
  const idsPagina2 = await listaCards.evaluateAll((els) =>
    els.map((el) => el.getAttribute("data-f1-carga-id") ?? ""),
  );
  expect(idsPagina2).toHaveLength(20);
  expect(idsPagina2.some((id) => idsPagina1.includes(id))).toBe(false);

  // Busca no servidor por placa.
  const busca = page.locator("#f1-busca");
  await busca.fill("MNO3P45");
  await busca.press("Enter");
  await esperarDados(page, 1);
  await expect(card(page, 150)).toBeVisible();
  await expect(listaCards).toHaveCount(1);
  await capture(page, "f1-1440-massa-busca-placa");
  await fila(page).getByRole("button", { name: "Limpar filtros" }).click();
  await esperarDados(page, 250);

  // Filtro de estado via painel (Na doca) e contagem coerente com a API.
  await fila(page).getByRole("button", { name: /Filtros/ }).click();
  await fila(page).locator("#f1-filtros").getByRole("button", { name: "Na doca", exact: true }).click();
  await fila(page).getByRole("button", { name: "Aplicar filtros" }).click();
  await expect(preview(page).locator('[data-f1-estado="carregando"]')).toHaveCount(0);
  await expect.poll(async () => Number(await preview(page).getAttribute("data-f1-total"))).toBeGreaterThan(0);
  const totalMontando = Number(await preview(page).getAttribute("data-f1-total"));
  const cardsMontando = await listaCards.evaluateAll((els) =>
    els.map((el) => el.textContent ?? ""),
  );
  expect(cardsMontando.length).toBeGreaterThan(0);
  expect(cardsMontando.every((t) => t.includes("Na doca"))).toBe(true);
  out.estados["massa-filtro-na-doca"] = { totalMontando, exibidas: cardsMontando.length };
  await capture(page, "f1-1440-massa-na-doca");
  await fila(page).getByRole("button", { name: "Limpar filtros" }).click();
  await esperarDados(page, 250);

  // Exceções: contagem do grupo = linhas listadas no recorte carregado.
  await fila(page).getByRole("tab", { name: "Exceções" }).click();
  const grupoPrecisa = fila(page).getByRole("button", { name: /Precisa de atenção/ });
  await expect(grupoPrecisa).toBeVisible();
  const textoGrupo = (await grupoPrecisa.textContent()) ?? "";
  const numeroGrupo = Number(/(\d+)\s+carga/.exec(textoGrupo)?.[1] ?? "0");
  expect(numeroGrupo).toBeGreaterThan(0);
  await grupoPrecisa.click();
  const linhasExcecao = fila(page).locator("[data-f1-excecao-carga]");
  await expect(linhasExcecao).toHaveCount(numeroGrupo);
  out.estados["massa-excecao"] = { grupo: "precisa_atencao", contagem: numeroGrupo };
  await capture(page, "f1-1440-massa-excecoes");
  await axe(page, "1440-massa-excecoes");

  writeFileSync(path.join(EVIDENCE, "medicoes-estados-massa.json"), JSON.stringify(out, null, 2));
});

test("interações: fallback, pinos/clusters/legenda, follow, polling, sem coordenada e UI antiga", async ({
  page,
  context,
}) => {
  const { out, capture, axe } = criarColetor();
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginAdmin(page, context);

  // Fallback obrigatório sem chave Google: degradação visível + atribuição.
  await page.goto(`${PREVIEW}?fonte=fixtures`);
  await esperarDados(page);
  await esperarMapa(page);
  await setTheme(page, "light");
  const provedor = await page.locator('[data-testid="f1-mapa"]').getAttribute("data-provedor");
  expect(["openfreemap", "osm", "google"]).toContain(provedor);
  // Sem chave no ambiente de preview, nunca é o Google principal.
  expect(provedor === "google" ? false : true).toBe(true);
  await expect(preview(page).getByText(/Mapa em modo simplificado/)).toBeVisible();
  const atr = page.locator('[data-f1-atribuicao="true"]');
  await expect(atr).toContainText(/OpenStreetMap|OpenFreeMap/);
  out.estados["fallback-provedor"] = {
    provedor,
    mensagem: await preview(page).getByText(/Mapa em modo simplificado/).textContent(),
  };
  await capture(page, "f1-1440-fallback-claro");
  await axe(page, "1440-fallback-claro");
  await setTheme(page, "dark");
  await capture(page, "f1-1440-fallback-escuro");
  await axe(page, "1440-fallback-escuro");
  await page.setViewportSize({ width: 390, height: 844 });
  await setTheme(page, "light");
  await page.waitForTimeout(250);
  await expect(preview(page).getByText(/Mapa em modo simplificado/)).toBeVisible();
  await expect(atr).toContainText(/OpenStreetMap|OpenFreeMap/);
  await capture(page, "f1-390-fallback-claro");
  await axe(page, "390-fallback-claro");
  await setTheme(page, "dark");
  await capture(page, "f1-390-fallback-escuro");
  await axe(page, "390-fallback-escuro");
  out.estados["fallback-capturas"] = [
    "f1-1440-fallback-claro",
    "f1-1440-fallback-escuro",
    "f1-390-fallback-claro",
    "f1-390-fallback-escuro",
  ];

  // Força OSM raster para o resto das medições determinísticas.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${PREVIEW}?fonte=fixtures&mapa=osm`);
  await esperarDados(page);
  await esperarMapa(page);
  await setTheme(page, "light");
  await expect(page.locator('[data-testid="f1-mapa"]')).toHaveAttribute("data-provedor", "osm");
  await expect(mapaBox(page)).toHaveAttribute("data-rota-visivel", "false");

  // Carga sem posição: "Sem sinal · nenhuma posição recebida", sem pino de motorista.
  await expect(page.locator('[data-marcador="motorista"]')).toHaveCount(2);
  await expect(card(page, 103)).toContainText("Sem sinal · nenhuma posição recebida");
  await expect(page.locator('[data-motorista-carga-id="c1030000-0000-4000-8000-000000000103"]')).toHaveCount(0);

  // Parada sem coordenada: Fora do mapa, motivo/campos e caminho para corrigir;
  // nunca vira pino.
  await card(page, 102).click();
  await expect(page.locator('[data-f1-detalhe-desktop="true"]')).toBeVisible();
  await fila(page).getByRole("tab", { name: "Pedidos" }).click();
  const linhaSemCoord = fila(page).locator("[data-f1-parada-linha]").filter({ hasText: "Posto Serra Azul" });
  await linhaSemCoord.click();
  const drawer = page.locator('[data-f1-detalhe-desktop="true"]');
  await expect(drawer.getByText("Fora do mapa (sem coordenada)")).toBeVisible();
  await expect(drawer.getByText(/Endereço sem número confirmado/)).toBeVisible();
  await expect(drawer.getByText(/Campos faltando: numero, latitude, longitude/)).toBeVisible();
  await expect(drawer.getByRole("link", { name: "Abrir pedido para corrigir o endereço" })).toBeVisible();
  await expect(page.locator('[data-pino][aria-label*="Posto Serra Azul"]')).toHaveCount(0);
  await capture(page, "f1-1440-fora-do-mapa");
  await axe(page, "1440-fora-do-mapa");
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);

  // Pino <-> linha: abre por pino, destaca a linha e o pino dentro do mapa.
  await fila(page).getByRole("tab", { name: "Cargas" }).click();
  await card(page, 101).click();
  await expect(drawer).toBeVisible();
  await drawer.getByRole("button", { name: /Lojas Horizonte/ }).click();
  await expect(page.locator('[data-pino][data-selecionado="true"]')).toHaveCount(1);
  await fila(page).getByRole("tab", { name: "Pedidos" }).click();
  const linhaLojas = fila(page).locator("[data-f1-parada-linha]").filter({ hasText: "Lojas Horizonte" });
  await expect(linhaLojas).toHaveAttribute("aria-current", "true");
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  // Abre pelo pino (a carga 101 está selecionada, todos os pinos dela soltos).
  const pinoLojas = page.locator('[data-pino][aria-label*="Lojas Horizonte"]');
  await pinoLojas.click();
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole("button", { name: /Lojas Horizonte/ })).toHaveAttribute("aria-current", "true");
  await expect
    .poll(() => page.evaluate(() => ({ tag: document.activeElement?.tagName, text: document.activeElement?.textContent ?? "" })))
    .toMatchObject({ tag: "H2" });
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);

  // Legenda: filtra estado no mapa, fecha com Esc e devolve foco ao gatilho.
  const legendaBtn = page.getByRole("button", { name: "Camadas e legenda" });
  await legendaBtn.click();
  const painelLegenda = page.locator("#f1-legenda");
  await expect(painelLegenda).toBeVisible();
  const entreguesAntes = await page.locator('[data-pino][data-pino="entregue"]').count();
  await painelLegenda.getByRole("button", { name: /^Entregue no mapa/ }).click();
  const entreguesDepois = await page.locator('[data-pino][data-pino="entregue"]').count();
  expect(entreguesDepois).toBeLessThan(entreguesAntes);
  await painelLegenda.getByRole("button", { name: /^Entregue no mapa/ }).click();
  await expect(page.locator('[data-pino][data-pino="entregue"]')).toHaveCount(entreguesAntes);
  await page.keyboard.press("Escape");
  await expect(painelLegenda).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.getAttribute("aria-label")))
    .toBe("Camadas e legenda");
  out.estados["legenda"] = { entreguesAntes, entreguesDepois };

  // Visão geral agrupa paradas em zoom baixo (pílula neutra com contagem).
  await page.getByRole("button", { name: "Visão geral com agrupamento de paradas" }).click();
  await expect
    .poll(async () => page.locator('[data-marcador="grupo"]').count(), { timeout: 5_000 })
    .toBeGreaterThan(0);
  const textoCluster = await page.locator('[data-marcador="grupo"]').first().innerText();
  expect(textoCluster).toMatch(/[→◉✓!•]/);
  out.estados["clusters"] = {
    grupos: await page.locator('[data-marcador="grupo"]').count(),
    soltos: await page.locator('[data-pino]').count(),
    simboloVisivel: textoCluster,
  };
  await capture(page, "f1-1440-clusters");
  await page.getByRole("button", { name: "Enquadrar carga selecionada" }).click();
  await page.waitForTimeout(300);
  await expect(page.locator('[data-pino][aria-label*="Mercado Bom Dia"]')).toHaveCount(1);
  await expect(page.locator('[data-pino][aria-label*="Lojas Horizonte"]')).toHaveCount(1);

  // Follow: liga, acompanha; arrastar o mapa desliga.
  const seguir = page.getByRole("button", { name: "Seguir carga selecionada" });
  await expect(seguir).toBeEnabled();
  await seguir.click();
  await expect(seguir).toHaveAttribute("aria-pressed", "true");
  const caixaMapa = await mapaArea(page).boundingBox();
  expect(caixaMapa).not.toBeNull();
  await page.mouse.move(caixaMapa!.x + caixaMapa!.width * 0.5, caixaMapa!.y + caixaMapa!.height * 0.62);
  await page.mouse.down();
  await page.mouse.move(caixaMapa!.x + caixaMapa!.width * 0.36, caixaMapa!.y + caixaMapa!.height * 0.55, { steps: 6 });
  await page.mouse.up();
  await expect(seguir).toHaveAttribute("aria-pressed", "false", { timeout: 5_000 });
  out.estados["follow"] = { ligadoArrastoDesligou: true };

  // Polling declarado ≤10 s: posição do motorista 101 muda sem recarregar.
  const motorista101 = page.locator('[data-motorista-carga-id="c1010000-0000-4000-8000-000000000101"]');
  await expect(motorista101).toHaveCount(1);
  const emAntes = await motorista101.getAttribute("data-posicao-em");
  const t0 = Date.now();
  await expect
    .poll(async () => motorista101.getAttribute("data-posicao-em"), { timeout: 10_000, intervals: [300] })
    .not.toBe(emAntes);
  const tempoPolling = Date.now() - t0;
  expect(tempoPolling).toBeLessThanOrEqual(10_000);
  expect(page.url()).toContain(PREVIEW);
  out.estados["polling"] = { emAntes, tempoPollingMs: tempoPolling };
  await capture(page, "f1-1440-polling");

  // UI antiga segue intacta (fora da flag de preview).
  await page.goto("/app/expedicao");
  await expect(preview(page)).toHaveCount(0);
  await expect(page.locator("main")).toBeVisible();

  writeFileSync(path.join(EVIDENCE, "medicoes-interacoes.json"), JSON.stringify(out, null, 2));
});


test("banner fixtures: presente em todos os estados/temas/tamanhos com contraste medido e axe 0", async ({
  page,
  context,
}) => {
  const { out, capture, axe } = criarColetor();
  await loginAdmin(page, context);
  const combos = [
    { sufixo: "1440-claro", width: 1440, height: 900, theme: "light" as const },
    { sufixo: "1440-escuro", width: 1440, height: 900, theme: "dark" as const },
    { sufixo: "390-claro", width: 390, height: 844, theme: "light" as const },
    { sufixo: "390-escuro", width: 390, height: 844, theme: "dark" as const },
    { sufixo: "320-claro", width: 320, height: 700, theme: "light" as const },
    { sufixo: "320-escuro", width: 320, height: 700, theme: "dark" as const },
  ];
  const estados: Record<string, unknown> = {};
  const medirEstado = async (chave: string, combo: (typeof combos)[number]) => {
    await afirmarTema(page, combo.theme);
    await afirmarBannerFixtures(page);
    const medida = await medirBanner(page);
    if (!medida) throw new Error(`banner ausente em ${chave}`);
    expect(medida.texto).toBe(TEXTO_DO_BANNER);
    expect(medida.dentroDaViewport, `${chave}: banner dentro da viewport`).toBe(true);
    expect(medida.overflowInterno, `${chave}: sem overflow interno`).toBe(false);
    const contraste = medirContrasteDoBanner(medida);
    expect(contraste.texto, `${chave}: texto do banner ≥4,5:1`).toBeGreaterThanOrEqual(4.5);
    expect(contraste.icone, `${chave}: ícone do banner ≥3:1`).toBeGreaterThanOrEqual(3);
    expect(contraste.borda, `${chave}: borda do banner ≥3:1`).toBeGreaterThanOrEqual(3);
    estados[chave] = { fonte: "fixtures", bannerPresente: true, medida, contraste };
  };

  for (const combo of combos) {
    await page.setViewportSize({ width: combo.width, height: combo.height });
    // normal
    await page.goto(`${PREVIEW}?fonte=fixtures&mapa=osm`);
    await esperarDados(page);
    await esperarMapa(page);
    await setTheme(page, combo.theme);
    await medirEstado(`banner-${combo.sufixo}-normal`, combo);
    await capture(page, `f1-banner-${combo.sufixo}-normal`);
    await axe(page, `banner-${combo.sufixo}-normal`);

    // drawer / detalhe aberto, com o banner ainda visível
    if (combo.width < 1024) {
      await page.locator('[data-f1-sheet="recolhido"]').getByRole("button", { name: "Ver detalhes" }).click();
      await expect(page.locator('[data-f1-detalhe-mobile="true"]')).toBeVisible();
    } else {
      await card(page, 101).click();
      await expect(page.locator('[data-f1-detalhe-desktop="true"]')).toBeVisible();
    }
    await medirEstado(`banner-${combo.sufixo}-drawer`, combo);
    await capture(page, `f1-banner-${combo.sufixo}-drawer`);
    await axe(page, `banner-${combo.sufixo}-drawer`);
    await page.keyboard.press("Escape");

    // carregando
    await page.goto(`${PREVIEW}?fonte=fixtures&mapa=osm&f1=carregando&atraso=5000`);
    await expect(page.locator('[data-f1-estado="carregando"]')).toBeVisible();
    await setTheme(page, combo.theme);
    await medirEstado(`banner-${combo.sufixo}-carregando`, combo);
    await capture(page, `f1-banner-${combo.sufixo}-carregando`);
    await axe(page, `banner-${combo.sufixo}-carregando`);

    // erro (simulado em fixtures: banner continua porque a fonte efetiva é fixtures)
    await page.goto(`${PREVIEW}?fonte=fixtures&mapa=osm&f1=erro`);
    await expect(page.locator('[data-f1-estado="erro"]')).toBeVisible();
    await setTheme(page, combo.theme);
    await medirEstado(`banner-${combo.sufixo}-erro`, combo);
    await capture(page, `f1-banner-${combo.sufixo}-erro`);
    await axe(page, `banner-${combo.sufixo}-erro`);

    // vazio
    await page.goto(`${PREVIEW}?fonte=fixtures&mapa=osm&f1=vazio`);
    await esperarDados(page, 0);
    await esperarMapa(page);
    await setTheme(page, combo.theme);
    await medirEstado(`banner-${combo.sufixo}-vazio`, combo);
    await capture(page, `f1-banner-${combo.sufixo}-vazio`);
    await axe(page, `banner-${combo.sufixo}-vazio`);
  }
  out.estados = { ...out.estados, bannerFixtures: estados };
  writeFileSync(path.join(EVIDENCE, "medicoes-banner-fixtures.json"), JSON.stringify(out, null, 2));
});

test("API real (#1371): padrão sem parâmetro chama o backend real, timeline legível, matriz 1440/390/320 × claro/escuro e erros 5xx/4xx", async ({
  page,
  context,
}) => {
  const { out, capture, axe, axeCompleto } = criarColetor();
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginAdmin(page, context);

  const idsPath = path.join(process.cwd(), "docs", "auditoria", "capturas", "ids-cargas.json");
  const idsOriginal = existsSync(idsPath) ? readFileSync(idsPath, "utf8") : null;
  execFileSync("pnpm", ["exec", "tsx", "scripts/seed-e2e-expedicao.ts"], {
    env: process.env,
    stdio: "pipe",
  });

  const rede: Array<{ method: string; path: string; status?: number }> = [];
  page.on("request", (req) => {
    const u = new URL(req.url());
    if (u.pathname.startsWith("/api/v1/shipments/")) {
      rede.push({ method: req.method(), path: `${u.pathname}${u.search}` });
    }
  });
  page.on("response", (res) => {
    const u = new URL(res.url());
    if (u.pathname.startsWith("/api/v1/shipments/")) {
      const alvo = [...rede].reverse().find((r) => r.path === `${u.pathname}${u.search}` && r.status === undefined);
      if (alvo) alvo.status = res.status();
    }
  });

  try {
    // ── 1. Sem parâmetro `fonte`: a prévia lê o backend real (nunca fixtures) ─
    await page.goto(`${PREVIEW}?mapa=osm`);
    await esperarApiCarregada(page);
    await setTheme(page, "light");
    await afirmarSemBannerFixtures(page);
    const mapaReqInicial = rede.filter((r) => r.path.startsWith("/api/v1/shipments/mapa"));
    expect(mapaReqInicial.length, "sem parâmetro: chamou /shipments/mapa").toBeGreaterThan(0);
    expect(mapaReqInicial.every((r) => r.method === "GET")).toBe(true);

    // Determinístico: o seed fixa 9001/9002/9003 no banco local compartilhado.
    const mapaResp = await page.request.get("/api/v1/shipments/mapa?limite=200");
    expect(mapaResp.status()).toBe(200);
    const mapaBody = (await mapaResp.json()) as {
      data: { cargas: Array<{ id: string; numero: number }> };
      meta: { total: number };
    };
    const numerosNaApi = mapaBody.data.cargas.map((c) => c.numero);
    expect(numerosNaApi).toEqual(expect.arrayContaining([9001, 9002, 9003]));
    await expect(card(page, 9001)).toBeVisible({ timeout: 10_000 });
    await expect(card(page, 9002)).toBeVisible();
    await expect(card(page, 9003)).toBeVisible();

    // 422 real do endpoint (validação do servidor) para evidência do contrato.
    const resp422Real = await page.request.get(
      "/api/v1/shipments/mapa?de=2026-12-27&ate=2026-12-26",
    );
    const corpo422Real = (await resp422Real.json()) as { error?: { message?: string } };
    expect(resp422Real.status()).toBe(422);
    const mensagem422Real = corpo422Real.error?.message ?? "";
    expect(mensagem422Real.length).toBeGreaterThan(5);

    // Drawer real da carga 9002: timeline real carregada, rótulos humanos e
    // status_antes → status_depois + motivo (P7), sem código cru de auditoria.
    await card(page, 9002).click();
    const drawer = page.locator('[data-f1-detalhe-desktop="true"]');
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole("heading", { name: "Linha do tempo" })).toBeVisible();
    await expect
      .poll(() => rede.some((r) => r.path.includes("/timeline") && r.method === "GET"), { timeout: 10_000 })
      .toBe(true);
    await expect(drawer.getByText("Carga atualizada").first()).toBeVisible({ timeout: 10_000 });
    await expect(drawer.getByText("Pedido separado").first()).toBeVisible();
    await expect(drawer.getByText(/Montando → Em rota/).first()).toBeVisible();
    await expect(drawer.getByText(/Motivo: Liberada para a rua após conferência/).first()).toBeVisible();
    const textoDrawer = (await drawer.innerText()).toLowerCase();
    expect(textoDrawer, "timeline sem código cru").not.toMatch(/shipment(\.|_order)/);
    const timelineInicial = await rolarAteTimelineVisivel(page, drawer);
    out.estados["api-real-drawer-inicial"] = {
      fonte: "api",
      bannerPresente: false,
      estado: "detalhe",
      timeline: "real",
      ...timelineInicial,
    };
    await capture(page, "f1-1440-api-real-drawer");
    await axe(page, "1440-api-real-drawer");
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);

    // ── 2. Matriz real 1440/390/320 × claro/escuro ────────────────────────────
    const combos = [
      { sufixo: "1440-claro", width: 1440, height: 900, theme: "light" as const },
      { sufixo: "1440-escuro", width: 1440, height: 900, theme: "dark" as const },
      { sufixo: "390-claro", width: 390, height: 844, theme: "light" as const },
      { sufixo: "390-escuro", width: 390, height: 844, theme: "dark" as const },
      { sufixo: "320-claro", width: 320, height: 700, theme: "light" as const },
      { sufixo: "320-escuro", width: 320, height: 700, theme: "dark" as const },
    ];
    const estados: Record<string, unknown> = {};
    const registrar = (chave: string, extra: Record<string, unknown> = {}) => {
      estados[chave] = { fonte: "api", bannerPresente: false, ...extra };
    };

    for (const combo of combos) {
      await page.setViewportSize({ width: combo.width, height: combo.height });

      // carregando (resposta real atrasada na rota do navegador)
      await setupRoutesApiParaEstado(page, "delay", 900);
      await page.goto(`${PREVIEW}?mapa=osm`);
      await expect(page.locator('[data-f1-estado="carregando"]')).toBeVisible({ timeout: 10_000 });
      await setTheme(page, combo.theme);
      await afirmarTema(page, combo.theme);
      await afirmarSemBannerFixtures(page);
      await capture(page, `f1-api-${combo.sufixo}-carregando`);
      await axe(page, `api-${combo.sufixo}-carregando`);
      registrar(`api-${combo.sufixo}-carregando`, { estado: "carregando" });
      await esperarApiCarregada(page);
      await page.unroute("**/api/v1/shipments/mapa*");

      // lista
      if (combo.width < 1024) {
        await page.locator("[data-f1-alternar-vista]").getByRole("button", { name: "Lista" }).click();
        await expect(fila(page)).toBeVisible();
      }
      await expect(card(page, 9002)).toBeVisible({ timeout: 10_000 });
      await setTheme(page, combo.theme);
      await afirmarTema(page, combo.theme);
      await afirmarSemBannerFixtures(page);
      await capture(page, `f1-api-${combo.sufixo}-lista`);
      await axe(page, `api-${combo.sufixo}-lista`);
      if (combo.width === 1440) await axeCompleto(page, `api-${combo.sufixo}-lista`);
      registrar(`api-${combo.sufixo}-lista`, { estado: "pronto" });

      // drawer/detalhe com timeline real carregada
      await card(page, 9002).click();
      const detalhe =
        combo.width < 1024
          ? page.locator('[data-f1-detalhe-mobile="true"]')
          : page.locator('[data-f1-detalhe-desktop="true"]');
      await expect(detalhe).toBeVisible();
      await expect(detalhe.getByRole("heading", { name: "Linha do tempo" })).toBeVisible();
      await expect(detalhe.getByText("Carga atualizada").first()).toBeVisible({ timeout: 10_000 });
      await expect(detalhe.getByText(/Montando → Em rota/).first()).toBeVisible();
      await afirmarSemBannerFixtures(page);
      const timelineDoCombo = await rolarAteTimelineVisivel(page, detalhe);
      await capture(page, `f1-api-${combo.sufixo}-drawer`);
      await axe(page, `api-${combo.sufixo}-drawer`);
      if (combo.width === 1440) await axeCompleto(page, `api-${combo.sufixo}-drawer`);
      registrar(`api-${combo.sufixo}-drawer`, {
        estado: "detalhe",
        timeline: "real",
        ...timelineDoCombo,
      });
      await page.keyboard.press("Escape");
      await expect(detalhe).toHaveCount(0);

      // erro real 5xx: mensagem amigável, nunca a crua do servidor; sem banner
      await setupRoutesApiParaEstado(page, "500");
      await page.goto(`${PREVIEW}?mapa=osm`);
      await expect(page.locator('[data-f1-estado="erro"]')).toBeVisible({ timeout: 15_000 });
      await setTheme(page, combo.theme);
      const erro5xx = page.locator('[data-f1-estado="erro"]');
      await expect(erro5xx).toContainText("Não foi possível carregar as cargas agora. Tente novamente em instantes.");
      await expect(erro5xx).not.toContainText("stack sensível do servidor");
      await afirmarSemBannerFixtures(page);
      await capture(page, `f1-api-${combo.sufixo}-erro-5xx`);
      await axe(page, `api-${combo.sufixo}-erro-5xx`);
      registrar(`api-${combo.sufixo}-erro-5xx`, { estado: "erro", status: 500 });
      await page.unroute("**/api/v1/shipments/mapa*");

      // erro real 4xx: mensagem acionável do envelope do servidor; sem banner
      await setupRoutesApiParaEstado(page, "422");
      await page.goto(`${PREVIEW}?mapa=osm`);
      await expect(page.locator('[data-f1-estado="erro"]')).toBeVisible({ timeout: 15_000 });
      await setTheme(page, combo.theme);
      const erro4xx = page.locator('[data-f1-estado="erro"]');
      await expect(erro4xx).toContainText("A data inicial não pode ser depois da data final.");
      await afirmarSemBannerFixtures(page);
      await capture(page, `f1-api-${combo.sufixo}-erro-4xx`);
      await axe(page, `api-${combo.sufixo}-erro-4xx`);
      registrar(`api-${combo.sufixo}-erro-4xx`, { estado: "erro", status: 422 });
      await page.unroute("**/api/v1/shipments/mapa*");

      // vazio real: GET real do backend com busca sem resultado
      await page.goto(`${PREVIEW}?mapa=osm`);
      await esperarApiCarregada(page);
      if (combo.width < 1024) {
        await page.locator("[data-f1-alternar-vista]").getByRole("button", { name: "Lista" }).click();
        await expect(fila(page)).toBeVisible();
      }
      await page.locator("#f1-busca").fill(`zzz-sem-resultado-${combo.sufixo}`);
      await page.locator("#f1-busca").press("Enter");
      await expect(preview(page)).toHaveAttribute("data-f1-total", "0", { timeout: 15_000 });
      await expect(page.locator('[data-f1-vazio="filtro"]')).toBeVisible();
      await setTheme(page, combo.theme);
      await afirmarTema(page, combo.theme);
      await afirmarSemBannerFixtures(page);
      await capture(page, `f1-api-${combo.sufixo}-vazio`);
      await axe(page, `api-${combo.sufixo}-vazio`);
      registrar(`api-${combo.sufixo}-vazio`, { estado: "vazio", total: 0, origem: "GET real busca sem resultado" });
    }

    const mapaReq = rede.filter((r) => r.path.startsWith("/api/v1/shipments/mapa"));
    const timelineReq = rede.filter((r) => r.path.includes("/timeline"));
    const mutantes = rede.filter((r) => ["POST", "PATCH", "PUT", "DELETE"].includes(r.method));
    expect(mapaReq.length).toBeGreaterThan(0);
    expect(mapaReq.every((r) => r.method === "GET")).toBe(true);
    expect(timelineReq.length).toBeGreaterThan(0);
    expect(timelineReq.every((r) => r.method === "GET")).toBe(true);
    expect(mutantes, `métodos mutantes: ${JSON.stringify(mutantes)}`).toEqual([]);

    out.estados = {
      ...out.estados,
      apiReal: {
        fontePadrao: "api",
        bannerPresente: false,
        deterministicos: { numerosNoMapa: [9001, 9002, 9003], totalBancoLocal: mapaBody.meta.total },
        resp5322Real: { status: resp422Real.status(), mensagem: mensagem422Real },
        matriz: estados,
      },
    };
    writeFileSync(path.join(EVIDENCE, "medicoes-api-real.json"), JSON.stringify(out, null, 2));
  } finally {
    if (idsOriginal !== null) writeFileSync(idsPath, idsOriginal);
    else if (existsSync(idsPath)) unlinkSync(idsPath);
  }
});

test("viewer: sem nenhuma ação de escrita nem requisição mutante na prévia", async ({
  page,
  context,
}) => {
  const creds = lerCreds();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/login");
  await page.locator("#email").fill(creds.users.viewer!.email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: /entrar/i }).click();
  await page.waitForURL(/\/app/, { timeout: 30_000 });

  const mutantes: string[] = [];
  page.on("request", (req) => {
    const metodo = req.method().toUpperCase();
    if (["POST", "PUT", "PATCH", "DELETE"].includes(metodo) && !req.url().includes("/auth/")) {
      mutantes.push(`${metodo} ${req.url()}`);
    }
  });

  await page.goto(`${PREVIEW}?fonte=fixtures&mapa=osm`);
  await esperarDados(page);
  await esperarMapa(page);
  await card(page, 101).click();
  await expect(page.locator('[data-f1-detalhe-desktop="true"]')).toBeVisible();
  await expect(page.locator('[data-f1-detalhe-desktop="true"]').getByRole("heading", { name: "Linha do tempo" })).toBeVisible();
  const texto = await preview(page).innerText();
  for (const proibido of ["Nova carga", "Publicar rota", "Salvar ordem", "Iniciar rota", "Concluir carga"]) {
    expect(texto).not.toContain(proibido);
  }
  await page.keyboard.press("Escape");
  expect(mutantes, `requisições mutantes: ${mutantes.join("; ")}`).toEqual([]);
});
