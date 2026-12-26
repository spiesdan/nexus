/**
 * MEDIÇÃO DE DESEMPENHO DA POC F0 — OpenFreeMap vetorial × OSM raster.
 *
 * Uso:
 *   node tests/visual/expedicao-v2/capture-performance.mjs http://127.0.0.1:8142 /caminho/saida
 *
 * Google Maps real não entra: não há chave de navegador no ambiente (G2 não
 * medido). O objetivo é comparar o fallback vetorial zero-custo com o raster
 * atual usando o MESMO renderizador MapLibre, os MESMOS dados (rota OSRM real
 * em fixture) e o MESMO Chromium headless.
 *
 * Limites declarados: Chromium headless com WebGL por software (SwiftShader),
 * rede local compartilhada e tiles de terceiros; os números servem para
 * comparar os dois caminhos neste ambiente, não como SLA de produção.
 */
import { chromium } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";

const BASE = process.argv[2] ?? "http://127.0.0.1:8142";
const SAIDA = process.argv[3] ?? ".";
mkdirSync(SAIDA, { recursive: true });

const navegador = await chromium.launch({
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-webgl"],
});

const PLACAR = [
  { provedor: "openfreemap", query: "", rotulo: "OpenFreeMap (vetorial)" },
  { provedor: "osm", query: "fallback=osm", rotulo: "OSM (raster, fallback)" },
];
const CENARIOS = [
  { largura: 1440, altura: 900, repeticoes: 3, tema: "claro" },
  { largura: 390, altura: 844, repeticoes: 2, tema: "claro" },
];

const execucoes = [];

async function medirQuadros(pagina, acao) {
  await pagina.evaluate(() => {
    window.__pocQuadros = [];
    let ultimo = performance.now();
    const laco = (agora) => {
      window.__pocQuadros.push(agora - ultimo);
      ultimo = agora;
      if (window.__pocQuadros.length < 900) requestAnimationFrame(laco);
    };
    requestAnimationFrame(laco);
  });
  await acao();
  const amostras = await pagina.evaluate(() => window.__pocQuadros ?? []);
  const validas = amostras.filter((x) => x > 0 && x < 500).sort((a, b) => a - b);
  return {
    quadros: validas.length,
    p50Ms: validas.length ? +validas[Math.floor(validas.length * 0.5)].toFixed(1) : null,
    p95Ms: validas.length ? +validas[Math.floor(validas.length * 0.95)].toFixed(1) : null,
    piorMs: validas.length ? +validas[validas.length - 1].toFixed(1) : null,
  };
}

let ordem = 0;
for (const cenario of CENARIOS) {
  for (let rep = 1; rep <= cenario.repeticoes; rep += 1) {
    for (const item of PLACAR) {
      ordem += 1;
      const contexto = await navegador.newContext({
        viewport: { width: cenario.largura, height: cenario.altura },
        locale: "pt-BR",
        colorScheme: "light",
      });
      await contexto.addInitScript(() => {
        window.__pocLongTasks = [];
        try {
          new PerformanceObserver((lista) => {
            for (const e of lista.getEntries()) window.__pocLongTasks.push(e.duration);
          }).observe({ entryTypes: ["longtask"] });
        } catch {
          /* Chromium sem longtask: fica vazio */
        }
      });
      const pagina = await contexto.newPage();
      const rede = new Map();
      const tarefasCorpo = [];
      pagina.on("response", (resposta) => {
        let host = "local";
        try {
          const u = new URL(resposta.url());
          if (!/^https?:$/.test(u.protocol)) return;
          host = u.hostname === "127.0.0.1" ? "local" : u.hostname;
        } catch {
          return;
        }
        const ch = resposta.headers()["content-length"];
        const item = {
          host,
          url: resposta.url(),
          status: resposta.status(),
          bytes: ch ? Number(ch) || 0 : 0,
        };
        rede.set(resposta, item);
        if (!item.bytes && resposta.request().resourceType() !== "document") {
          tarefasCorpo.push(
            resposta
              .body()
              .then((corpo) => {
                item.bytes = corpo.length;
              })
              .catch(() => undefined),
          );
        }
      });
      const params = new URLSearchParams({ tema: cenario.tema });
      if (item.query) {
        for (const [k, v] of new URLSearchParams(item.query)) params.set(k, v);
      }
      const inicioWall = Date.now();
      await pagina.goto(`${BASE}/poc/bancada.html?${params.toString()}`, {
        waitUntil: "domcontentloaded",
        timeout: 120_000,
      });
      await pagina.waitForFunction(
        () =>
          document.querySelector('[data-testid="poc-map"]')?.getAttribute("data-mapa-pronto") === "true",
        null,
        { timeout: 45_000 },
      );
      const wallMs = Date.now() - inicioWall;
      await pagina.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => undefined);
      await pagina.waitForTimeout(700);

      await Promise.allSettled(tarefasCorpo);
      const entradasRede = [...rede.values()];
      const porHost = {};
      let totalTransfer = 0;
      for (const r of entradasRede) {
        totalTransfer += r.bytes;
        if (!porHost[r.host]) porHost[r.host] = { requisicoes: 0, transferBytes: 0 };
        porHost[r.host].requisicoes += 1;
        porHost[r.host].transferBytes += r.bytes;
      }
      const dados = await pagina.evaluate(() => {
        const navegacao = performance.getEntriesByType("navigation")[0];
        const mapa = document.querySelector('[data-testid="poc-map"]');
        return {
          provedorEfetivo: mapa?.getAttribute("data-provedor"),
          prontoEmMs: window.__pocProntoEm ? Math.round(window.__pocProntoEm) : null,
          domContentLoadedMs: navegacao ? Math.round(navegacao.domContentLoadedEventEnd) : null,
          loadEventMs: navegacao ? Math.round(navegacao.loadEventEnd) : null,
          longTasks: {
            quantidade: (window.__pocLongTasks ?? []).length,
            totalMs: Math.round((window.__pocLongTasks ?? []).reduce((s, x) => s + x, 0)),
            maiorMs: Math.round(Math.max(0, ...(window.__pocLongTasks ?? []))),
          },
          marcadores: document.querySelectorAll(".poc-marcador").length,
          clusters: document.querySelectorAll('[data-marcador="grupo"]').length,
          zoom: Number(mapa?.dataset.zoom ?? 0),
          hardwareConcurrency: navigator.hardwareConcurrency,
        };
      });
      dados.recursosTotal = entradasRede.length;
      dados.transferBytes = totalTransfer;
      dados.porHost = porHost;

      // Pan sintético para medir fluidez de quadros (mesmo trajeto nos dois provedores).
      const caixaMapa = await pagina.locator('[data-testid="poc-map"]').boundingBox();
      let pan = { quadros: 0, p50Ms: null, p95Ms: null, piorMs: null };
      if (caixaMapa) {
        const cx = caixaMapa.x + caixaMapa.width / 2;
        const cy = caixaMapa.y + caixaMapa.height / 2;
        await pagina.mouse.move(cx, cy);
        await pagina.mouse.down();
        await pagina.mouse.move(cx - 60, cy + 20, { steps: 8 });
        await pagina.mouse.up();
        await pagina.waitForTimeout(500);
        pan = await medirQuadros(pagina, async () => {
          await pagina.mouse.move(cx, cy);
          await pagina.mouse.down();
          await pagina.mouse.move(cx - 180, cy + 60, { steps: 24 });
          await pagina.mouse.up();
        });
      }

      const linha = {
        ordem,
        provedorPedido: item.provedor,
        provedorRotulo: item.rotulo,
        provedorEfetivo: dados.provedorEfetivo,
        viewport: `${cenario.largura}x${cenario.altura}`,
        tema: cenario.tema,
        repeticao: rep,
        wallMs,
        ...dados,
        pan,
      };
      execucoes.push(linha);
      console.log(
        `#${ordem} ${item.provedor} ${linha.viewport} r${rep} pronto=${dados.prontoEmMs}ms wall=${wallMs}ms req=${dados.recursosTotal} transfer=${(dados.transferBytes / 1024).toFixed(0)}KB longTasks=${dados.longTasks.quantidade}/${dados.longTasks.totalMs}ms panP95=${pan.p95Ms}ms`,
      );
      await contexto.close();
    }
  }
}

function mediana(valores) {
  const validos = valores.filter((v) => typeof v === "number" && Number.isFinite(v)).sort((a, b) => a - b);
  if (validos.length === 0) return null;
  const meio = Math.floor(validos.length / 2);
  return validos.length % 2 ? validos[meio] : +((validos[meio - 1] + validos[meio]) / 2).toFixed(1);
}

const resumo = {};
for (const item of PLACAR) {
  for (const cenario of CENARIOS) {
    const chave = `${item.provedor}-${cenario.largura}`;
    const grupo = execucoes.filter(
      (e) => e.provedorPedido === item.provedor && e.viewport === `${cenario.largura}x${cenario.altura}`,
    );
    resumo[chave] = {
      provedor: item.rotulo,
      viewport: `${cenario.largura}x${cenario.altura}`,
      execucoes: grupo.length,
      provedorEfetivo: [...new Set(grupo.map((e) => e.provedorEfetivo))],
      prontoEmMsMediana: mediana(grupo.map((e) => e.prontoEmMs)),
      wallMsMediana: mediana(grupo.map((e) => e.wallMs)),
      transferKBMediana: mediana(grupo.map((e) => Math.round(e.transferBytes / 1024))),
      requisicoesMediana: mediana(grupo.map((e) => e.recursosTotal)),
      longTaskMsMediana: mediana(grupo.map((e) => e.longTasks.totalMs)),
      panP95MsMediana: mediana(grupo.map((e) => e.pan.p95Ms)),
      hosts: [...new Set(grupo.flatMap((e) => Object.keys(e.porHost)))],
    };
  }
}

const saida = {
  geradoEm: new Date().toISOString(),
  ambiente: {
    chromium: "Playwright headless",
    webgl: "ANGLE/SwiftShader (software)",
    rede: "local, provedores públicos de tile e OSRM (rota em fixture)",
    googleMaps: "nao_medido_sem_chave",
  },
  execucoes,
  resumo,
};
writeFileSync(`${SAIDA}/performance-poc.json`, JSON.stringify(saida, null, 2));
console.log("RESUMO", JSON.stringify(resumo, null, 2));
await navegador.close();
