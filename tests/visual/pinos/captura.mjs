/**
 * CAPTURA DA BANCADA DOS PINOS — Playwright sobre o build do `build.mjs`.
 *
 *     node tests/visual/pinos/captura.mjs http://127.0.0.1:8137 /caminho/saida
 *
 * Mede, no DOM, o que o aceite pede e que não se prova por leitura de código:
 * alvo de toque (getBoundingClientRect), pulso sob `prefers-reduced-motion`,
 * contagem de pinos/grupos e a fluidez do zoom/pan (rAF p95). Os números saem
 * no stdout, junto do nome de cada PNG.
 */
import { chromium } from "@playwright/test";

const BASE = process.argv[2] ?? "http://127.0.0.1:8137";
const SAIDA = process.argv[3] ?? ".";
const navegador = await chromium.launch();

async function medirPagina(pagina, rotulo) {
  await pagina.waitForSelector("[data-pino]", { timeout: 30_000 }).catch(() => undefined);
  await pagina.waitForTimeout(4500);

  const pinos = await pagina.evaluate(() => {
    const nos = [...document.querySelectorAll("[data-pino]")];
    const medidas = nos.map((n) => {
      const r = n.getBoundingClientRect();
      return {
        estado: n.getAttribute("data-pino"),
        // O z que ordena marcadores é o do elemento do MapLibre (o transform
        // dele cria o stacking context); ler o do desenho mediria o vazio.
        z: Number(getComputedStyle(n.closest(".maplibregl-marker") ?? n).zIndex) || 0,
        largura: r.width,
        altura: r.height,
        alvo: n.getAttribute("data-alvo"),
      };
    });
    const menores = medidas.reduce(
      (m, x) => (x.largura < m.largura || x.altura < m.altura ? x : m),
      medidas[0] ?? { largura: 0, altura: 0 },
    );
    const proxima = medidas.find((x) => x.estado === "proxima");
    return {
      total: medidas.length,
      menor: menores,
      menorLargura: Math.min(...medidas.map((x) => x.largura)),
      menorAltura: Math.min(...medidas.map((x) => x.altura)),
      proxima,
      maiorZ: Math.max(...medidas.map((x) => x.z)),
      grupos: document.querySelectorAll('[data-marcador="grupo"]').length,
      legendas: document.querySelectorAll('[role="group"] button').length,
    };
  });

  console.info(`${rotulo}:`, JSON.stringify(pinos));
  return pinos;
}

async function quadros(pagina, acao, rotulo) {
  await pagina.evaluate(() => {
    window.__quadros = [];
    let ultimo = performance.now();
    const laco = (agora) => {
      window.__quadros.push(agora - ultimo);
      ultimo = agora;
      if (window.__quadros.length < 900) requestAnimationFrame(laco);
    };
    requestAnimationFrame(laco);
  });
  await acao();
  const amostras = await pagina.evaluate(() => window.__quadros ?? []);
  const validas = amostras.filter((x) => x > 0 && x < 500).sort((a, b) => a - b);
  const p95 = validas[Math.floor(validas.length * 0.95)] ?? 0;
  const pior = validas[validas.length - 1] ?? 0;
  console.info(
    `${rotulo}: quadros=${validas.length} p95=${p95.toFixed(1)}ms pior=${pior.toFixed(1)}ms`,
  );
}

for (const [nome, largura, altura] of [
  ["1440", 1440, 900],
  ["390", 390, 844],
]) {
  const contexto = await navegador.newContext({
    viewport: { width: largura, height: altura },
    locale: "pt-BR",
  });
  const pagina = await contexto.newPage();
  await pagina.goto(`${BASE}/bancada.html`, { waitUntil: "domcontentloaded", timeout: 120_000 });
  await medirPagina(pagina, `pinos ${nome}`);
  await pagina.screenshot({ path: `${SAIDA}/pinos-depois-${nome}.png` });

  const caixa = await pagina.locator(".maplibregl-canvas").boundingBox();
  if (caixa) {
    const x = caixa.x + caixa.width / 2;
    const y = caixa.y + caixa.height / 2;

    // Aquece os tiles (o primeiro arrasto sempre paga o carregamento) e só
    // então mede o pan.
    await pagina.mouse.move(x, y);
    await pagina.mouse.down();
    await pagina.mouse.move(x - 80, y + 30, { steps: 10 });
    await pagina.mouse.up();
    await pagina.waitForTimeout(800);
    await quadros(
      pagina,
      async () => {
        await pagina.mouse.move(x, y);
        await pagina.mouse.down();
        await pagina.mouse.move(x - 240, y + 90, { steps: 20 });
        await pagina.mouse.up();
      },
      `pan ${nome}`,
    );

    // Selecionar pelo clique: o pino tem de vir à frente de todos (z 100).
    // Depois da medição de pan: o balão aberto reposiciona a cada quadro e
    // contaminaria o número.
    const alvo = pagina.locator('[data-pino][data-chave="p9"]');
    if ((await alvo.count()) > 0) {
      // O pan pode ter tirado o pino da vista; o clique é disparado no nó, que
      // é o mesmo caminho do ouvinte do MapLibre.
      await alvo.evaluate((el) => el.dispatchEvent(new MouseEvent("click", { bubbles: true })));
      await pagina.waitForTimeout(500);
      const z = await pagina.evaluate(() => {
        const n = document.querySelector('[data-pino][data-chave="p9"]');
        const raiz = n?.closest(".maplibregl-marker");
        return raiz ? Number(getComputedStyle(raiz).zIndex) : -1;
      });
      console.info(`selecionada p9 ${nome}: z-index=${z}`);
      await pagina.screenshot({ path: `${SAIDA}/pinos-depois-${nome}-selecionada.png` });
    }

    // Legenda = filtro por TECLADO: foca o chip de "Na fila", Enter esconde o
    // estado, e a contagem de pinos no DOM cai.
    const chip = pagina.getByRole("button", { name: /Na fila/ });
    if ((await chip.count()) > 0) {
      const antes = await pagina.locator("[data-pino]").count();
      await chip.focus();
      await pagina.keyboard.press("Enter");
      await pagina.waitForTimeout(500);
      const depois = await pagina.locator("[data-pino]").count();
      const pressed = await chip.getAttribute("aria-pressed");
      console.info(`filtro teclado ${nome}: pinos ${antes} -> ${depois}, aria-pressed=${pressed}`);
      await pagina.keyboard.press("Enter");
      await pagina.waitForTimeout(300);
    }

    // O botão de zoom-out é determinístico: cada clique é um nível (o wheel
    // varia com o sistema). Para no primeiro zoom em que o agrupamento existe.
    const agrupar = async () => {
      for (let i = 0; i < 8; i++) {
        await pagina.locator(".maplibregl-ctrl-zoom-out").click();
        await pagina.waitForTimeout(450);
        if ((await pagina.locator('[data-marcador="grupo"]').count()) > 0) return i + 1;
      }
      return 0;
    };
    await quadros(pagina, agrupar, `zoom-out ${nome}`);
    const agrupado = await medirPagina(pagina, `agrupado ${nome}`);
    await pagina.screenshot({ path: `${SAIDA}/pinos-depois-${nome}-agrupado.png` });
    if (agrupado.grupos === 0) {
      console.info(`AVISO ${nome}: nenhum grupo visível — o zoom pode não ter chegado a ≤ 10`);
    }
  }

  // Pulso com o sistema pedindo menos movimento.
  const reduzido = await contexto.newPage();
  await reduzido.emulateMedia({ reducedMotion: "reduce" });
  await reduzido.goto(`${BASE}/bancada.html`, { waitUntil: "domcontentloaded" });
  await reduzido.waitForSelector(".pino-pulso", { timeout: 30_000 }).catch(() => undefined);
  const animacao = await reduzido.evaluate(() => {
    const el = document.querySelector(".pino-pulso");
    return el ? getComputedStyle(el).animationName : "sem-pulso";
  });
  console.info(`reduced-motion ${nome}: animation-name=${animacao}`);
  await reduzido.close();
  await contexto.close();
}

// O caso "fora do mapa": todas as paradas sem coordenada.
const contextoFora = await navegador.newContext({ viewport: { width: 1440, height: 900 } });
const fora = await contextoFora.newPage();
await fora.goto(`${BASE}/bancada.html?fora`, { waitUntil: "domcontentloaded" });
await fora.waitForTimeout(2500);
await fora.screenshot({ path: `${SAIDA}/pinos-depois-1440-fora-do-mapa.png` });
console.info(
  "fora do mapa:",
  await fora.evaluate(() => document.body.innerText.includes("no mapa")),
);
await contextoFora.close();

await navegador.close();
