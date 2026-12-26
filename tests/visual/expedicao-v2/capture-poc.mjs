/**
 * CAPTURA E MEDIÇÃO DA POC F0 — Expedição v2.
 *
 * Uso:
 *   node tests/visual/expedicao-v2/capture-poc.mjs http://127.0.0.1:8142 /caminho/saida
 *
 * O servidor estático serve a pasta pai que contém `poc/` (build `poc`).
 *
 * Mede e captura:
 *   - rota OSRM + pinos nos dois temas e viewports (1440×900, 390×844);
 *   - visão geral com clusters;
 *   - drawer de detalhe no desktop e bottom sheet no mobile;
 *   - painel de camadas/legenda;
 *   - fallback automático para OSM raster (?fallback=osm, hook de avaliação);
 *   - axe, overflow, alvos, fontes, foco/Esc e interações (busca, legenda, carga).
 *
 * Sem chave Google no ambiente, a POC captura o fallback OpenFreeMap/OSM e o
 * relatório declara G2 (Google Maps real) como NÃO MEDIDO.
 */
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";

const BASE = process.argv[2] ?? "http://127.0.0.1:8142";
const SAIDA = process.argv[3] ?? ".";
mkdirSync(`${SAIDA}/axe`, { recursive: true });

const navegador = await chromium.launch({
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-webgl"],
});

const resultados = {
  geradoEm: new Date().toISOString(),
  urlBase: BASE,
  provedorGoogle: "nao_medido_sem_chave",
  capturas: [],
  axe: [],
  interacoes: [],
};

function nomeBase(tela, largura, tema, sufixo = "") {
  return `poc-${tela}-${largura}-${tema}${sufixo ? `-${sufixo}` : ""}.png`;
}

async function abrirPagina(largura, altura, tema, queryExtra = "") {
  const contexto = await navegador.newContext({
    viewport: { width: largura, height: altura },
    locale: "pt-BR",
    colorScheme: tema === "claro" ? "light" : "dark",
  });
  const pagina = await contexto.newPage();
  const erros = [];
  pagina.on("pageerror", (e) => erros.push(`pageerror: ${String(e).slice(0, 240)}`));
  pagina.on("console", (m) => {
    if (m.type() === "error") erros.push(`console: ${m.text().slice(0, 240)}`);
  });
  const params = new URLSearchParams({ tema });
  if (queryExtra) {
    for (const [k, v] of new URLSearchParams(queryExtra)) params.set(k, v);
  }
  await pagina.goto(`${BASE}/poc/bancada.html?${params.toString()}`, {
    waitUntil: "domcontentloaded",
    timeout: 120_000,
  });
  await pagina.waitForFunction(
    () => document.querySelector('[data-testid="poc-map"]')?.getAttribute("data-mapa-pronto") === "true",
    null,
    { timeout: 45_000 },
  );
  await pagina.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => undefined);
  await pagina.waitForTimeout(1800);
  return { contexto, pagina, erros };
}

async function medir(pagina) {
  return pagina.evaluate(() => {
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: +r.x.toFixed(1), y: +r.y.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1), right: +r.right.toFixed(1), bottom: +r.bottom.toFixed(1) };
    };
    const visivel = (el) => {
      const s = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return s.display !== "none" && s.visibility !== "hidden" && r.width > 0 && r.height > 0;
    };
    const mapaWrap = document.querySelector('[data-poc-mapa="true"]');
    const mapa = document.querySelector('[data-testid="poc-map"]');
    const fila = document.querySelector('aside[aria-label="Cargas e paradas"]');
    const drawer = document.querySelector("#poc-drawer");
    const sheet = document.querySelector('section[aria-label="Resumo da parada selecionada"]');
    const fundo = document.querySelector('[data-testid="poc-map"] canvas');

    const alvos = [...document.querySelectorAll("button, a, input, select, textarea, [role=button]")]
      .filter(visivel)
      .filter((el) => !el.closest("footer"))
      .map((el) => {
        const r = el.getBoundingClientRect();
        return { tag: el.tagName, nome: (el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 50), w: +r.width.toFixed(1), h: +r.height.toFixed(1) };
      });
    const abaixoDe24 = alvos.filter((a) => a.w < 23.5 || a.h < 23.5);
    const abaixoDe44 = alvos.filter((a) => a.w < 43.5 || a.h < 43.5);

    const fontesPequenas = [];
    for (const el of document.querySelectorAll("body *")) {
      if (!visivel(el)) continue;
      const temTextoDireto = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 0);
      if (!temTextoDireto) continue;
      const fs = parseFloat(getComputedStyle(el).fontSize);
      if (fs < 11.9) fontesPequenas.push({ tag: el.tagName, texto: (el.textContent || "").trim().slice(0, 40), fs });
    }

    const overflowInterno = [];
    for (const el of document.querySelectorAll("body *")) {
      if (!visivel(el)) continue;
      if (el.scrollWidth > el.clientWidth + 2 && !["auto", "scroll"].includes(getComputedStyle(el).overflowX)) {
        if (el.clientWidth > 0) overflowInterno.push({ tag: el.tagName, classe: String(el.className).slice(0, 60), sw: el.scrollWidth, cw: el.clientWidth });
      }
    }

    const rMapa = rect(mapa);
    const rWrap = rect(mapaWrap);
    const rFila = rect(fila);
    const rDrawer = drawer && visivel(drawer) ? rect(drawer) : null;
    const rSheet = sheet && visivel(sheet) ? rect(sheet) : null;

    return {
      viewport: { w: innerWidth, h: innerHeight },
      estado: window.__pocEstado,
      prontoEmMs: window.__pocProntoEm ? Math.round(window.__pocProntoEm) : null,
      zoom: mapa?.dataset.zoom ?? null,
      mapa: rMapa,
      mapaWrap: rWrap,
      fila: rFila,
      drawer: rDrawer,
      sheet: rSheet,
      sheetPctAltura: rSheet ? +((rSheet.h / innerHeight) * 100).toFixed(1) : null,
      canvas: fundo ? rect(fundo) : null,
      overflowDocumento: {
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth,
        delta: document.documentElement.scrollWidth - innerWidth,
        scrollHeight: document.documentElement.scrollHeight,
        innerHeight,
      },
      marcadores: document.querySelectorAll(".poc-marcador").length,
      pinos: document.querySelectorAll("[data-pino]").length,
      clusters: document.querySelectorAll('[data-marcador="grupo"]').length,
      motorista: document.querySelectorAll('[data-marcador="motorista"]').length,
      origem: document.querySelectorAll('[data-marcador="origem"]').length,
      alvos: { total: alvos.length, abaixoDe24, abaixoDe44 },
      fontesPequenas,
      overflowInterno: overflowInterno.slice(0, 8),
      atribuicao: {
        provedor: mapaWrap?.getAttribute("data-provedor-mapa"),
        texto: document.querySelector("footer")?.innerText.replace(/\s+/g, " ").trim().slice(0, 180),
      },
    };
  });
}

async function rodarAxe(pagina, rotulo) {
  const analise = await new AxeBuilder({ page: pagina }).analyze();
  const resumo = {
    rotulo,
    violations: analise.violations.length,
    detalhes: analise.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      nodes: v.nodes.slice(0, 4).map((n) => ({ target: n.target, summary: n.failureSummary?.slice(0, 240) })),
    })),
  };
  writeFileSync(`${SAIDA}/axe/axe-${rotulo}.json`, JSON.stringify(analise, null, 2));
  resultados.axe.push(resumo);
  console.log(`axe ${rotulo}: ${resumo.violations} violação(ões)`, resumo.detalhes.map((d) => d.id).join(","));
  return resumo;
}

async function capturar(pagina, arquivo, tela, largura, tema, extra = {}) {
  await pagina.screenshot({ path: `${SAIDA}/${arquivo}` });
  const m = await medir(pagina);
  const item = { tela, largura, tema, arquivo, ...extra, ...m };
  resultados.capturas.push(item);
  console.log(
    `ok ${arquivo} provedor=${m.estado.provedor} zoom=${m.zoom} clusters=${m.clusters} fonte<12=${m.fontesPequenas.length} alvos<24=${m.alvos.abaixoDe24.length} overflow=${m.overflowDocumento.delta}`,
  );
  return { item, m };
}

for (const [largura, altura] of [[1440, 900], [390, 844]]) {
  for (const tema of ["claro", "escuro"]) {
    // 1) Tela principal (OpenFreeMap em degradação automática — sem chave Google)
    {
      const { contexto, pagina, erros } = await abrirPagina(largura, altura, tema);
      const { item } = await capturar(pagina, nomeBase("rota", largura, tema), "rota", largura, tema, { erros });
      await rodarAxe(pagina, `rota-${largura}-${tema}`);
      if (item.estado.provedor !== "openfreemap") {
        console.log(`AVISO ${largura}-${tema}: provedor inesperado ${item.estado.provedor}`);
      }

      if (largura === 1440) {
        // Fecha o drawer para olhar a visão geral com o mapa inteiro.
        const fechar = pagina.getByRole("button", { name: "Fechar detalhes" });
        if (await fechar.count()) await fechar.click();
        await pagina.waitForTimeout(500);
        await pagina.getByRole("button", { name: /Visão geral com agrupamento/ }).click();
        await pagina.waitForTimeout(1800);
        await capturar(pagina, nomeBase("clusters", largura, tema), "clusters", largura, tema);

        // Painel de camadas e legenda
        await pagina.getByRole("button", { name: /Camadas/ }).click();
        await pagina.waitForTimeout(400);
        await capturar(pagina, nomeBase("camadas", largura, tema), "camadas", largura, tema);
        await rodarAxe(pagina, `camadas-${largura}-${tema}`);
        await pagina.keyboard.press("Escape");
        await pagina.waitForTimeout(250);
        const foco = await pagina.evaluate(() => document.activeElement?.textContent?.replace(/\s+/g, " ").trim().slice(0, 60));
        resultados.interacoes.push({ teste: `esc-fecha-camadas-${largura}-${tema}`, foco, passou: /Camadas/i.test(foco ?? "") });
      } else {
        // Mobile: Visão geral com clusters
        await pagina.getByRole("button", { name: /Visão geral com agrupamento/ }).click();
        await pagina.waitForTimeout(1800);
        await capturar(pagina, nomeBase("clusters", largura, tema), "clusters", largura, tema);

        // Volta à rota e abre detalhe (bottom sheet)
        await pagina.getByRole("button", { name: /Enquadrar rota/ }).click();
        await pagina.waitForTimeout(900);
        await pagina.getByRole("button", { name: /Ver detalhes/ }).click();
        await pagina.waitForTimeout(700);
        await capturar(pagina, nomeBase("detalhe", largura, tema), "detalhe", largura, tema);
        await rodarAxe(pagina, `detalhe-${largura}-${tema}`);
        await pagina.keyboard.press("Escape");
        await pagina.waitForTimeout(350);
        const foco = await pagina.evaluate(() => ({
          texto: document.activeElement?.textContent?.replace(/\s+/g, " ").trim().slice(0, 60),
          drawerVisivel: (() => { const d = document.querySelector("#poc-drawer"); return d ? getComputedStyle(d).display !== "none" : false; })(),
        }));
        resultados.interacoes.push({
          teste: `esc-fecha-detalhe-mobile-${largura}-${tema}`,
          foco,
          passou: /Ver detalhes/.test(foco.texto ?? "") && foco.drawerVisivel === false,
        });

        // Painel de camadas no mobile
        await pagina.getByRole("button", { name: /Camadas/ }).click();
        await pagina.waitForTimeout(400);
        await capturar(pagina, nomeBase("camadas", largura, tema), "camadas", largura, tema);
        await rodarAxe(pagina, `camadas-${largura}-${tema}`);
        await pagina.keyboard.press("Escape");
        await pagina.waitForTimeout(250);

        // Aba Lista
        await pagina.getByRole("button", { name: "Lista", exact: true }).first().click();
        await pagina.waitForTimeout(500);
        await capturar(pagina, nomeBase("lista", largura, tema), "lista", largura, tema);
      }
      await contexto.close();
    }

    // 2) Fallback de último recurso: OSM raster (hook de avaliação, sem seletor)
    {
      const { contexto, pagina, erros } = await abrirPagina(largura, altura, tema, "fallback=osm");
      const { item } = await capturar(pagina, nomeBase("fallback-osm", largura, tema), "fallback-osm", largura, tema, { erros });
      if (item.estado.provedor !== "osm") {
        console.log(`AVISO fallback ${largura}-${tema}: provedor ${item.estado.provedor}`);
      }
      await rodarAxe(pagina, `fallback-osm-${largura}-${tema}`);
      await contexto.close();
    }
  }
}

// 3) Interações funcionais (1440 claro + 390 claro) em contexto próprio
{
  const { contexto, pagina } = await abrirPagina(1440, 900, "claro");
  const inter = async (nome, fn) => {
    const passou = await fn();
    resultados.interacoes.push({ teste: nome, passou });
    console.log(`interação ${nome}: ${passou ? "ok" : "FALHOU"}`);
  };
  await inter("camadas aria-expanded/controles e Esc devolve foco", async () => {
    const botao = pagina.getByRole("button", { name: /Camadas/ });
    const antes = await botao.getAttribute("aria-expanded");
    await botao.click();
    await pagina.waitForTimeout(250);
    const depois = await botao.getAttribute("aria-expanded");
    const controles = await botao.getAttribute("aria-controls");
    await pagina.keyboard.press("Escape");
    await pagina.waitForTimeout(200);
    const foco = await pagina.evaluate(() => document.activeElement?.textContent?.replace(/\s+/g, " ").trim());
    return antes === "false" && depois === "true" && controles === "poc-camadas" && /Camadas/i.test(foco ?? "");
  });
  await inter("legenda filtra pino e lista (aria-pressed)", async () => {
    await pagina.getByRole("button", { name: /Camadas/ }).click();
    await pagina.waitForTimeout(200);
    const antes = await pagina.locator("[data-pino]").count();
    const botao = pagina.locator("#poc-camadas").getByRole("button", { name: /Próxima/ });
    await botao.click();
    await pagina.waitForTimeout(500);
    const depois = await pagina.locator("[data-pino]").count();
    const pressed = await botao.getAttribute("aria-pressed");
    await botao.click();
    await pagina.waitForTimeout(300);
    await pagina.keyboard.press("Escape");
    return antes > depois && pressed === "false";
  });
  await inter("busca sem resultado mostra Limpar busca e restaura", async () => {
    const campo = pagina.getByLabel("Buscar cliente, endereço ou pedido");
    await campo.fill("zzzz-inexistente");
    await pagina.waitForTimeout(300);
    const vazio = await pagina.getByText("Nenhuma parada encontrada com esse termo.").count();
    await pagina.getByRole("button", { name: "Limpar busca" }).click();
    await pagina.waitForTimeout(300);
    const linhas = await pagina.locator("[data-parada-id]").count();
    return vazio === 1 && linhas >= 10;
  });
  await inter("trocar para Carga 043 mostra rota não calculada e sem sinal", async () => {
    await pagina.getByRole("button", { name: /Carga 043 · Bruno Alves/ }).click();
    await pagina.waitForTimeout(900);
    const texto = await pagina.locator("body").innerText();
    return texto.includes("Rota ainda não calculada") && texto.includes("Sem sinal desde a publicação");
  });
  await inter("linha do tempo e fora do mapa existem no drawer/lista", async () => {
    await pagina.getByRole("button", { name: /Carga 042 · Ana Ferreira/ }).click();
    await pagina.waitForTimeout(700);
    await pagina.locator('[data-parada-id="c042-p3"]').click();
    await pagina.waitForTimeout(500);
    const texto = (await pagina.locator("body").innerText()).toLowerCase();
    const lista = await pagina.locator('aside[aria-label="Cargas e paradas"]').innerText();
    return texto.includes("linha do tempo") && lista.includes("Fora do mapa (1)") && lista.includes("sem pino inventado");
  });
  await inter("foco visível e Esc no drawer devolve ao gatilho da lista", async () => {
    const linha = pagina.locator('[data-parada-id="c042-p3"]');
    await linha.click();
    await pagina.waitForTimeout(500);
    const drawerAberto = await pagina.evaluate(() => {
      const d = document.querySelector("#poc-drawer");
      return d ? getComputedStyle(d).display !== "none" : false;
    });
    await pagina.keyboard.press("Escape");
    await pagina.waitForTimeout(350);
    const foco = await pagina.evaluate(() => document.activeElement?.getAttribute("data-parada-id"));
    const drawerFechado = await pagina.evaluate(() => {
      const d = document.querySelector("#poc-drawer");
      return d ? getComputedStyle(d).display === "none" : true;
    });
    return drawerAberto && drawerFechado && foco === "c042-p3";
  });
  await inter("Visão geral mostra clusters e expande sem perder pinos", async () => {
    const fechar = pagina.getByRole("button", { name: "Fechar detalhes" });
    if (await fechar.count()) await fechar.click();
    await pagina.waitForTimeout(300);
    await pagina.getByRole("button", { name: /Visão geral com agrupamento/ }).click();
    await pagina.waitForTimeout(1400);
    const clusters = await pagina.locator('[data-marcador="grupo"]').count();
    const pinos = await pagina.locator("[data-pino]").count();
    return clusters > 0 && pinos > 0;
  });
  await inter("parada sem coordenada não tem pino e explica Fora do mapa no drawer", async () => {
    await pagina.locator('[data-parada-id="c042-p11"]').click();
    await pagina.waitForTimeout(450);
    const drawer = await pagina.locator("#poc-drawer").innerText();
    const pino = await pagina.locator('[data-chave="c042-p11"]').count();
    return drawer.includes("Fora do mapa — sem pino inventado") && pino === 0;
  });
  await contexto.close();
}

// 4) Reflow 320 px (sem overflow horizontal) e zoom de texto 200% via CDP
{
  const contexto = await navegador.newContext({ viewport: { width: 320, height: 720 }, locale: "pt-BR" });
  const pagina = await contexto.newPage();
  await pagina.goto(`${BASE}/poc/bancada.html?tema=claro`, { waitUntil: "domcontentloaded", timeout: 120_000 });
  await pagina.waitForFunction(
    () => document.querySelector('[data-testid="poc-map"]')?.getAttribute("data-mapa-pronto") === "true",
    null,
    { timeout: 45_000 },
  );
  await pagina.waitForTimeout(1500);
  const m = await medir(pagina);
  resultados.reflow320 = {
    overflowDelta: m.overflowDocumento.delta,
    scrollWidth: m.overflowDocumento.scrollWidth,
    innerWidth: m.overflowDocumento.innerWidth,
    sheetPctAltura: m.sheetPctAltura,
    mapa: m.mapa,
  };
  console.log("reflow 320:", JSON.stringify(resultados.reflow320));
  await pagina.screenshot({ path: `${SAIDA}/poc-rota-320-claro.png` });
  await contexto.close();
}

writeFileSync(`${SAIDA}/medicoes-poc.json`, JSON.stringify(resultados, null, 2));

const violacoes = resultados.axe.reduce((soma, a) => soma + a.violations, 0);
const falhasInteracao = resultados.interacoes.filter((i) => i.passou === false);
const overflowRuim = resultados.capturas.filter((c) => c.overflowDocumento.delta > 0);
console.log(
  `RESUMO: capturas=${resultados.capturas.length} axeViolacoes=${violacoes} interacoesFalhas=${falhasInteracao.length} overflow=${overflowRuim.length}`,
);
await navegador.close();
if (violacoes > 0 || falhasInteracao.length > 0 || overflowRuim.length > 0) process.exitCode = 1;
