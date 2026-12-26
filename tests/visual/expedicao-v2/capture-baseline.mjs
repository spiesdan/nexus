/**
 * CAPTURA DO BASELINE VISUAL — Expedição atual.
 *
 * Uso:
 *   node tests/visual/expedicao-v2/capture-baseline.mjs http://127.0.0.1:8142 /caminho/saida
 *
 * O servidor estático deve servir a raiz que contém `lista/` (build baseline-lista)
 * e `detalhe/` (build tests/visual/expedicao).
 *
 * Captura lista e detalhe/rota em 1440×900 e 390×844, claro e escuro.
 */
import { chromium } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";

const BASE = process.argv[2] ?? "http://127.0.0.1:8142";
const SAIDA = process.argv[3] ?? ".";
mkdirSync(SAIDA, { recursive: true });

const navegador = await chromium.launch({
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-webgl"],
});

const TELAS = [
  { id: "lista", url: `${BASE}/lista/bancada.html`, espera: 1200 },
  { id: "rota", url: `${BASE}/detalhe/bancada.html`, espera: 6500 },
];
const TAMANHOS = [
  { id: "1440", width: 1440, height: 900 },
  { id: "390", width: 390, height: 844 },
];
const TEMAS = ["claro", "escuro"];

const medidas = [];
for (const tela of TELAS) {
  for (const tamanho of TAMANHOS) {
    for (const tema of TEMAS) {
      const temaAttr = tema === "claro" ? "light" : "dark";
      const contexto = await navegador.newContext({
        viewport: { width: tamanho.width, height: tamanho.height },
        locale: "pt-BR",
        colorScheme: tema === "claro" ? "light" : "dark",
      });
      const pagina = await contexto.newPage();
      const erros = [];
      pagina.on("pageerror", (e) => erros.push(String(e).slice(0, 300)));
      await pagina.goto(tela.url, { waitUntil: "domcontentloaded", timeout: 120_000 });
      // Fontes locais também no harness antigo de detalhe.
      if (tela.id === "rota") {
        await pagina.addStyleTag({
          content:
            '@font-face{font-family:Inter;src:url(/detalhe/inter-latin-wght-normal.woff2) format("woff2");font-weight:100 900;font-display:swap}:root{--font-inter:Inter,system-ui,sans-serif}',
        });
      }
      await pagina.evaluate((t) => {
        document.documentElement.setAttribute("data-theme", t);
        document.documentElement.style.colorScheme = t;
      }, temaAttr);
      await pagina.waitForTimeout(tela.espera);
      if (tela.id === "rota") {
        await pagina.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined);
        await pagina.waitForTimeout(1200);
      }
      const nome = `baseline-${tela.id}-${tamanho.id}-${tema}.png`;
      await pagina.screenshot({ path: `${SAIDA}/${nome}` });
      if (tela.id === "rota" && tamanho.id === "390") {
        const grupo = pagina.getByRole("group", { name: "Ver" });
        const botaoMapa = grupo.getByRole("button", { name: /Mapa/ });
        if (await botaoMapa.count()) {
          await botaoMapa.click();
          await pagina.evaluate(() => window.scrollTo(0, 0));
          await pagina.waitForTimeout(1500);
          const nomeMapa = `baseline-rota-390-${tema}-mapa.png`;
          await pagina.screenshot({ path: `${SAIDA}/${nomeMapa}` });
          console.log(`ok ${nomeMapa}`);
        }
      }
      const info = await pagina.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        scrollHeight: document.documentElement.scrollHeight,
        innerHeight: window.innerHeight,
        canvas: document.querySelectorAll(".maplibregl-canvas").length,
      }));
      medidas.push({ tela: tela.id, tamanho: tamanho.id, tema, arquivo: nome, ...info, erros });
      console.log(`ok ${nome}`, JSON.stringify(info), erros.length ? `ERROS=${erros.length}` : "");
      await contexto.close();
    }
  }
}
writeFileSync(`${SAIDA}/medicoes-baseline.json`, JSON.stringify(medidas, null, 2));
await navegador.close();
