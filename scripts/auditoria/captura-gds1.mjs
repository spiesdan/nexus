/**
 * CAPTURA G-DS1 — evidência visual mínima do Plano 02 (F0/F1/quick wins).
 *
 * Roda no workflow `capturas.yml` (cenário `gds1`), contra o SHA em `inputs.ref`,
 * com o MESMO stack local (Supabase + baseline + seed E2E) das capturas de produto.
 * Salva PNG + medidas objetivas (tema real, overflow, alvos do botão Fechar,
 * `aria-invalid`, alertas, contraste do botão primário) em
 * `docs/auditoria/capturas/gds1/`.
 *
 * NÃO imprime credenciais nem dado pessoal; o seed E2E é fictício e local.
 */
import { chromium } from "@playwright/test";
import { createHmac } from "node:crypto";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const RAIZ = process.cwd();
const BASE = process.env.AUDIT_BASE_URL ?? "http://localhost:3001";
const SAIDA = join(RAIZ, "docs", "auditoria", "capturas", "gds1");
const DB_URL = process.env.GDS1_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const RECORTE = process.env.GDS1_RECORTE ?? "completo";
const REF = process.env.GDS1_REF ?? process.env.GITHUB_SHA ?? "desconhecido";
const creds = JSON.parse(readFileSync(join(RAIZ, ".e2e-creds.json"), "utf8"));
const ROTAS_EXTRA = (process.env.ROTAS_EXTRA ?? "")
  .split(",")
  .map((r) => r.trim())
  .filter(Boolean);

const VIEWPORTS = [
  { nome: "1440x900", width: 1440, height: 900 },
  { nome: "390x844", width: 390, height: 844 },
];
const TEMAS = ["escuro", "claro"];
const REGISTROS = [];

mkdirSync(SAIDA, { recursive: true });

function psql(sql) {
  return execFileSync("psql", [DB_URL, "-v", "ON_ERROR_STOP=1", "-q", "-t", "-A", "-c", sql], {
    encoding: "utf8",
  }).trim();
}
function accentAtual() {
  const valor = psql("select coalesce(accent_hex, '') from public.platform_branding where id = 1;");
  return valor || null;
}
function definirAccent(hex) {
  psql(
    `insert into public.platform_branding (id, accent_hex) values (1, '${hex}') ` +
      `on conflict (id) do update set accent_hex = excluded.accent_hex, updated_at = now();`,
  );
}
function restaurarAccent(anterior) {
  const valor = anterior ? `'${anterior}'` : "NULL";
  psql(
    `insert into public.platform_branding (id, accent_hex) values (1, ${valor}) ` +
      `on conflict (id) do update set accent_hex = excluded.accent_hex, updated_at = now();`,
  );
}

function totp(segredoBase32) {
  const alfabeto = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const c of segredoBase32.replace(/=+$/, "").toUpperCase()) {
    const v = alfabeto.indexOf(c);
    if (v < 0) continue;
    bits += v.toString(2).padStart(5, "0");
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  const chave = Buffer.from(bytes);
  const contador = Math.floor(Date.now() / 1000 / 30);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(contador));
  const h = createHmac("sha1", chave).update(buf).digest();
  const off = h[h.length - 1] & 0x0f;
  return ((h.readUInt32BE(off) & 0x7fffffff) % 1_000_000).toString().padStart(6, "0");
}

function rgbTuple(css) {
  const m = String(css).match(/rgba?\(([^)]+)\)/);
  if (!m) return null;
  const partes = m[1].split(",").slice(0, 3).map((x) => Number(x.trim()));
  return partes.length === 3 && partes.every((n) => Number.isFinite(n)) ? partes : null;
}
function luminancia(partes) {
  const [r, g, b] = partes.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contraste(a, b) {
  const la = luminancia(a);
  const lb = luminancia(b);
  return Number(((Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)).toFixed(2));
}

const navegador = await chromium.launch();

async function novoContexto({ tema, vp, storageState }) {
  const contexto = await navegador.newContext({
    viewport: { width: vp.width, height: vp.height },
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
    reducedMotion: "reduce",
    ...(storageState ? { storageState } : {}),
  });
  await contexto.addInitScript(
    (valor) => {
      try {
        window.localStorage.setItem("nexus-theme", valor);
      } catch {
        /* origem ainda não pronta */
      }
    },
    tema === "claro" ? "light" : "dark",
  );
  return contexto;
}

function ouvir(page) {
  const logs = { console: [], rede: [] };
  page.on("console", (m) => {
    if (m.type() === "error") logs.console.push(m.text().slice(0, 200));
  });
  page.on("response", (r) => {
    if (r.status() >= 500) logs.rede.push(`${r.status()} ${new URL(r.url()).pathname}`);
  });
  return logs;
}

async function assentar(page) {
  await page.waitForLoadState("domcontentloaded").catch(() => undefined);
  await page.waitForLoadState("networkidle", { timeout: 4000 }).catch(() => undefined);
  await page.evaluate(() => document.fonts?.ready).catch(() => undefined);
  await page.waitForTimeout(500);
}

async function capturar(page, { nome, tema, vp, rota, logs, extra }) {
  const pasta = join(SAIDA, tema, vp.nome);
  mkdirSync(pasta, { recursive: true });
  const arquivo = join(pasta, `${nome}.png`);
  // `animations: disabled` congela transições/animações (ex.: o glyph de tema
  // no cabeçalho) para o hash de pixels ser determinístico entre dois SHAs.
  const buffer = await page.screenshot({ path: arquivo, animations: "disabled" });
  const sha256 = createHash("sha256").update(buffer).digest("hex");
  const medidas = await page.evaluate(() => {
    const doc = document.documentElement;
    const fechar = [...document.querySelectorAll('[aria-label="Fechar"]')].map((el) => {
      const r = el.getBoundingClientRect();
      return {
        w: Math.round(r.width),
        h: Math.round(r.height),
        visivel: r.width > 0 && r.height > 0,
        dentroDeDialogo: Boolean(el.closest('[role="dialog"]')),
      };
    });
    const dialogo = document.querySelector('[role="dialog"]');
    const tituloDialogo = dialogo?.querySelector("h2, [data-slot='dialog-title'], [data-slot='sheet-title']");
    const rFechar = dialogo?.querySelector('[aria-label="Fechar"]')?.getBoundingClientRect();
    // O h2 é bloco e ocupa a largura toda; o que importa é a caixa do TEXTO
    // (senão o X no canto direito "sobrepõe" um título que termina no meio).
    let rTitulo = null;
    if (tituloDialogo) {
      const range = document.createRange();
      range.selectNodeContents(tituloDialogo);
      const caixa = range.getBoundingClientRect();
      rTitulo = { left: caixa.left, right: caixa.right, top: caixa.top, bottom: caixa.bottom };
    }
    const sobrepoeTitulo = Boolean(
      rFechar &&
        rTitulo &&
        rFechar.left < rTitulo.right &&
        rFechar.right > rTitulo.left &&
        rFechar.top < rTitulo.bottom &&
        rFechar.bottom > rTitulo.top,
    );
    return {
      titulo: document.title,
      url: location.pathname + location.search,
      dataTheme: doc.getAttribute("data-theme"),
      overflowHorizontal: doc.scrollWidth - doc.clientWidth,
      alertas: [...document.querySelectorAll('[role="alert"]')]
        .map((e) => (e.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 200))
        .filter(Boolean),
      invalidos: [...document.querySelectorAll('[aria-invalid="true"]')].map(
        (e) => e.id || e.getAttribute("name") || e.tagName,
      ),
      fechar,
      dialogo: dialogo
        ? {
            w: Math.round(dialogo.getBoundingClientRect().width),
            h: Math.round(dialogo.getBoundingClientRect().height),
            sobrepoeTitulo,
          }
        : null,
      ariaPressed: [...document.querySelectorAll('[aria-pressed="true"]')].map((e) =>
        (e.textContent ?? "").trim().slice(0, 60),
      ),
      selectsNativos: [...document.querySelectorAll("select")].map((e) => ({
        id: e.id,
        borda: getComputedStyle(e).borderColor,
        fundo: getComputedStyle(e).backgroundColor,
      })),
      toasts: document.querySelectorAll("[data-sonner-toast]").length,
      textoVisivel: (document.body.innerText || "").replace(/\s+/g, " ").trim().length,
    };
  });
  REGISTROS.push({
    nome,
    tema,
    viewport: vp.nome,
    rota,
    arquivo: `gds1/${tema}/${vp.nome}/${nome}.png`,
    sha256,
    ...medidas,
    errosDeConsole: [...new Set(logs?.console ?? [])].slice(0, 5),
    falhasDeRede: [...new Set(logs?.rede ?? [])].slice(0, 5),
    ...(extra ?? {}),
  });
  console.log(
    `${tema.padEnd(6)} ${vp.nome.padEnd(8)} ${nome.padEnd(34)} tema=${medidas.dataTheme} overflow=${medidas.overflowHorizontal} alertas=${medidas.alertas.length} invalidos=${medidas.invalidos.length}`,
  );
}

async function preencher(page, seletor, valor) {
  for (let tentativa = 0; tentativa < 5; tentativa++) {
    await page.fill(seletor, valor);
    if ((await page.inputValue(seletor)) === valor) return;
    await page.waitForLoadState("networkidle").catch(() => undefined);
  }
  throw new Error(`não consegui preencher ${seletor}`);
}

async function capturarLoginErro(tema, vp) {
  const contexto = await novoContexto({ tema, vp });
  const page = await contexto.newPage();
  const logs = ouvir(page);
  try {
    await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded", timeout: 30000 });
    await assentar(page);
    await preencher(page, "#email", "email-invalido");
    await preencher(page, "#password", "curta");
    await page.locator('button[type="submit"]').first().click();
    await page.waitForSelector('[aria-invalid="true"]', { timeout: 4000 }).catch(() => undefined);
    await page.waitForTimeout(300);
    await capturar(page, {
      nome: "login-erro-campo",
      tema,
      vp,
      rota: "/login",
      logs,
      extra: {
        temResumo: await page
          .locator('[role="alert"], [role="status"]')
          .count()
          .catch(() => 0),
      },
    });
  } catch (e) {
    REGISTROS.push({ nome: "login-erro-campo", tema, viewport: vp.nome, erro: String(e).slice(0, 300) });
    console.error(`ERRO login-erro-campo ${tema}/${vp.nome}: ${String(e).slice(0, 200)}`);
  } finally {
    await contexto.close();
  }
}

async function capturarMarcaAdversarial(hex, rotulo) {
  definirAccent(hex);
  // `marcaDaInstalacao` é memoizada por 30 s no processo (TTL_MS em
  // lib/branding/instalacao.ts); edição direta no banco só aparece depois.
  await new Promise((r) => setTimeout(r, 31_000));
  for (const vp of VIEWPORTS) {
    const contexto = await novoContexto({ tema: "escuro", vp });
    const page = await contexto.newPage();
    const logs = ouvir(page);
    try {
      await page.goto(`${BASE}/login?captura=${Date.now()}`, {
        waitUntil: "domcontentloaded",
        timeout: 30000,
      });
      await assentar(page);
      const estilo = await page.evaluate(() => {
        const b = document.querySelector('button[type="submit"]');
        const raiz = getComputedStyle(document.documentElement);
        const vars = {
          accent: raiz.getPropertyValue("--color-accent").trim(),
          accentFg: raiz.getPropertyValue("--color-accent-fg").trim(),
          accentHover: raiz.getPropertyValue("--color-accent-hover").trim(),
        };
        if (!b) return { vars, botao: null };
        const cs = getComputedStyle(b);
        return {
          vars,
          botao: { color: cs.color, backgroundColor: cs.backgroundColor, texto: (b.textContent ?? "").trim() },
        };
      });
      const cor = estilo?.botao ? rgbTuple(estilo.botao.color) : null;
      const fundo = estilo?.botao ? rgbTuple(estilo.botao.backgroundColor) : null;
      const contrasteBotao = cor && fundo ? contraste(cor, fundo) : null;
      await capturar(page, {
        nome: `login-marca-${rotulo}`,
        tema: "escuro",
        vp,
        rota: "/login",
        logs,
        extra: {
          marca: {
            accent_hex: hex,
            variaveisCss: estilo?.vars ?? null,
            botao: estilo?.botao ?? null,
            contrasteCalculado: contrasteBotao,
          },
        },
      });
    } catch (e) {
      REGISTROS.push({
        nome: `login-marca-${rotulo}`,
        tema: "escuro",
        viewport: vp.nome,
        erro: String(e).slice(0, 300),
      });
      console.error(`ERRO login-marca-${rotulo} ${vp.nome}: ${String(e).slice(0, 200)}`);
    } finally {
      await contexto.close();
    }
  }
}

async function obterStorage() {
  const vp = VIEWPORTS[0];
  const contexto = await novoContexto({ tema: "escuro", vp });
  const page = await contexto.newPage();
  try {
    await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded", timeout: 30000 });
    await assentar(page);
    const email = creds.users?.admin?.email ?? creds.users?.manager?.email;
    if (!email) throw new Error("seed sem users.admin/manager");
    await preencher(page, "#email", email);
    await preencher(page, "#password", creds.password);
    await page.locator('button[type="submit"]').first().click();
    await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30000 }).catch(() => undefined);
    if (
      page.url().includes("/mfa") ||
      (await page.locator("input[autocomplete=one-time-code]").count()) > 0
    ) {
      const segredo = creds.admin_totp?.secret ?? creds.dono_totp?.secret;
      if (!segredo) throw new Error("MFA pedido e seed sem segredo TOTP para admin");
      const codigo = totp(segredo);
      const caixas = page.locator('[role="group"] input[maxlength="1"]');
      if ((await caixas.count()) >= 6) {
        await caixas.first().click();
        await page.keyboard.type(codigo, { delay: 60 });
      } else {
        await page.locator("input[autocomplete=one-time-code]").first().fill(codigo);
        const botao = page.locator('button[type="submit"]').first();
        if (await botao.isEnabled().catch(() => false)) await botao.click();
      }
      await page.waitForURL((u) => !u.pathname.includes("/mfa"), { timeout: 30000 }).catch(() => undefined);
    }
    await page.waitForLoadState("networkidle").catch(() => undefined);
    if (page.url().includes("/login") || page.url().includes("/mfa")) {
      throw new Error(`login do seed não concluiu (url=${page.url()})`);
    }
    return await contexto.storageState();
  } finally {
    await contexto.close();
  }
}

async function autenticado(tema, vp, storage, nome, fn) {
  const contexto = await novoContexto({ tema, vp, storageState: storage });
  const page = await contexto.newPage();
  const logs = ouvir(page);
  try {
    await fn(page, logs);
  } catch (e) {
    REGISTROS.push({ nome, tema, viewport: vp.nome, erro: String(e).slice(0, 300) });
    console.error(`ERRO ${nome} ${tema}/${vp.nome}: ${String(e).slice(0, 200)}`);
  } finally {
    await contexto.close();
  }
}

async function capturarPedidos(storage) {
  for (const tema of TEMAS) {
    for (const vp of VIEWPORTS) {
      await autenticado(tema, vp, storage, "pedidos", async (page, logs) => {
        await page.goto(`${BASE}/app/pedidos`, { waitUntil: "domcontentloaded", timeout: 30000 });
        await assentar(page);
        await capturar(page, { nome: "pedidos", tema, vp, rota: "/app/pedidos", logs });
      });
    }
  }
}

async function capturarDialogo(storage) {
  for (const vp of VIEWPORTS) {
    await autenticado("escuro", vp, storage, "dialog-criar-token", async (page, logs) => {
      await page.goto(`${BASE}/app/settings/api-tokens`, {
        waitUntil: "domcontentloaded",
        timeout: 30000,
      });
      await assentar(page);
      await page.getByRole("button", { name: /Criar token/i }).click();
      await page.waitForSelector('[role="dialog"]', { timeout: 5000 });
      await page.waitForTimeout(400);
      await capturar(page, {
        nome: "dialog-criar-token",
        tema: "escuro",
        vp,
        rota: "/app/settings/api-tokens",
        logs,
      });
    });
  }
}

async function capturarSheet(storage) {
  for (const vp of VIEWPORTS) {
    await autenticado("escuro", vp, storage, "sheet-novo-agendamento", async (page, logs) => {
      await page.goto(`${BASE}/app/agenda`, { waitUntil: "domcontentloaded", timeout: 30000 });
      await assentar(page);
      const botao = page.locator('[data-testid="novo-agendamento"]');
      if ((await botao.count()) === 0) throw new Error("botão novo-agendamento ausente");
      const habilitado = await botao.isEnabled();
      if (!habilitado) throw new Error("botão novo-agendamento desabilitado (sem tipo de agendamento)");
      await botao.click();
      await page.waitForSelector('[role="dialog"]', { timeout: 5000 });
      // Abrir o Sheet consulta a disponibilidade e dispara um toast de aviso no
      // seed (sem jornada configurada); no celular ele cobre o cabeçalho. Espera
      // o toast aparecer e expirar (4 s) antes de fotografar o estado do Sheet.
      await page.waitForSelector("[data-sonner-toast]", { timeout: 2500 }).catch(() => undefined);
      await page
        .waitForFunction(
          () => document.querySelectorAll("[data-sonner-toast]").length === 0,
          null,
          { timeout: 7000 },
        )
        .catch(() => undefined);
      await page.waitForTimeout(300);
      await capturar(page, {
        nome: "sheet-novo-agendamento",
        tema: "escuro",
        vp,
        rota: "/app/agenda",
        logs,
      });
    });
  }
}

async function capturarExpedicao(storage) {
  const rotaCarga = ROTAS_EXTRA.find((r) => /^\/app\/expedicao\/[^/]+$/.test(r));
  for (const tema of TEMAS) {
    for (const vp of VIEWPORTS) {
      await autenticado(tema, vp, storage, "expedicao", async (page, logs) => {
        await page.goto(`${BASE}/app/expedicao`, { waitUntil: "domcontentloaded", timeout: 30000 });
        await assentar(page);
        await capturar(page, {
          nome: "expedicao",
          tema,
          vp,
          rota: "/app/expedicao",
          logs,
        });
        if (rotaCarga) {
          await page.goto(`${BASE}${rotaCarga}`, { waitUntil: "domcontentloaded", timeout: 30000 });
          await assentar(page);
          await capturar(page, {
            nome: "expedicao-painel-pedidos",
            tema,
            vp,
            rota: rotaCarga,
            logs,
          });
          // Selo h-4 com texto de 12 px (risco de corte): o bloco "Adicionar
          // pedidos" é um <details> que nasce recolhido. Abre, espera a fila
          // carregar, mede cada selo visível e fotografa com o selo em foco.
          const resumoAdicionar = page.locator("#bloco-adicionar summary");
          if ((await resumoAdicionar.count()) > 0) {
            await resumoAdicionar.click();
            await page
              .waitForSelector('[data-testid="painel-pedidos-disponiveis"] .h-4', { timeout: 10000 })
              .catch(() => undefined);
            await page.waitForTimeout(600);
          }
          const selos = await page.evaluate(() => {
            const painel =
              document.querySelector('[data-testid="painel-pedidos-disponiveis"]') ?? document;
            return [...painel.querySelectorAll(".h-4")]
              .filter((el) => {
                const t = (el.textContent ?? "").trim();
                return t.length > 0 && t.length < 40;
              })
              .map((el) => {
                const r = el.getBoundingClientRect();
                const cs = getComputedStyle(el);
                return {
                  texto: (el.textContent ?? "").trim().slice(0, 30),
                  w: Math.round(r.width),
                  h: Math.round(r.height),
                  fontSize: cs.fontSize,
                  lineHeight: cs.lineHeight,
                  scrollHeight: el.scrollHeight,
                  clientHeight: el.clientHeight,
                };
              });
          });
          if (selos.length > 0) {
            await page.evaluate(() => {
              const painel = document.querySelector('[data-testid="painel-pedidos-disponiveis"]');
              const alvo = painel?.querySelector(".h-4");
              alvo?.scrollIntoView({ block: "center", inline: "nearest" });
            });
            await page.waitForTimeout(400);
            await capturar(page, {
              nome: "expedicao-painel-selos",
              tema,
              vp,
              rota: rotaCarga,
              logs,
              extra: { selosHz4: selos },
            });
          }
        }
      });
    }
  }
}

async function capturarEmitirNota(storage) {
  for (const tema of TEMAS) {
    for (const vp of VIEWPORTS) {
      await autenticado(tema, vp, storage, "emitir-nota", async (page, logs) => {
        await page.goto(`${BASE}/app/notas?aba=emitir`, {
          waitUntil: "domcontentloaded",
          timeout: 30000,
        });
        await assentar(page);
        const candidatos = page.getByRole("button", { name: /^Emitir nota$/i });
        const totalEmitir = await candidatos.count();
        const botaoEmitir = candidatos.last();
        const emitirInfo = totalEmitir
          ? {
              existe: true,
              ocorrencias: totalEmitir,
              habilitado: await botaoEmitir.isEnabled().catch(() => false),
            }
          : { existe: false, ocorrencias: 0, habilitado: false };
        await capturar(page, {
          nome: "emitir-nota-pedido",
          tema,
          vp,
          rota: "/app/notas?aba=emitir",
          logs,
          extra: { botaoEmitir: emitirInfo },
        });
        if (emitirInfo.existe && emitirInfo.habilitado) {
          await botaoEmitir.click();
          await page.waitForTimeout(500);
          await capturar(page, {
            nome: "emitir-nota-erro-campo",
            tema,
            vp,
            rota: "/app/notas?aba=emitir",
            logs,
          });
        }
        const avulsa = page.getByRole("button", { name: /NF-e de venda avulsa/i }).first();
        if (await avulsa.count()) {
          await avulsa.click();
          await page.waitForTimeout(600);
          await capturar(page, {
            nome: "emitir-nota-avulsa",
            tema,
            vp,
            rota: "/app/notas?aba=emitir",
            logs,
          });
        }
      });
    }
  }
}

try {
  if (RECORTE === "baseline") {
    for (const tema of TEMAS) {
      for (const vp of VIEWPORTS) {
        await capturarLoginErro(tema, vp);
      }
    }
    const storage = await obterStorage();
    await capturarPedidos(storage);
  } else {
    // 1. Login com erro de campo (marca padrão)
    for (const vp of VIEWPORTS) await capturarLoginErro("escuro", vp);
    for (const vp of VIEWPORTS) await capturarLoginErro("claro", vp);

    // 2. Marca adversarial (amarela e vermelha) no login
    const anterior = accentAtual();
    try {
      await capturarMarcaAdversarial("#facc15", "amarela");
      await capturarMarcaAdversarial("#dc2626", "vermelha");
    } finally {
      restaurarAccent(anterior);
      // Devolve ao processo a marca padrão antes das telas autenticadas.
      await new Promise((r) => setTimeout(r, 31_000));
    }

    // 3. Telas autenticadas
    const storage = await obterStorage();
    await capturarPedidos(storage);
    await capturarDialogo(storage);
    await capturarSheet(storage);
    await capturarExpedicao(storage);
    await capturarEmitirNota(storage);
  }
} finally {
  const arquivo = join(SAIDA, "medicoes-gds1.json");
  writeFileSync(
    arquivo,
    JSON.stringify(
      {
        ref: REF,
        recorte: RECORTE,
        base: BASE,
        geradoEm: new Date().toISOString(),
        registros: REGISTROS,
      },
      null,
      2,
    ) + "\n",
  );
  await navegador.close();
  const pngs = REGISTROS.filter((r) => r.sha256).length;
  console.log(`\nG-DS1: ${pngs} capturas · ${arquivo}`);
  if (pngs === 0) process.exitCode = 1;
}
