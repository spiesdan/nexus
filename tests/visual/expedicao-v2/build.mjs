/**
 * BUILD DA BANCADA VISUAL — Expedição v2 (F0).
 *
 * Modos:
 *   node tests/visual/expedicao-v2/build.mjs baseline-lista /caminho/saida
 *   node tests/visual/expedicao-v2/build.mjs poc            /caminho/saida
 *
 * Reaproveita o mesmo padrão da bancada visual existente da Expedição:
 * esbuild para o bundle, Tailwind para o CSS do produto, sem Next/Supabase.
 */
import { createRequire } from "node:module";
import {
  copyFileSync,
  existsSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  mkdirSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const AQUI = dirname(fileURLToPath(import.meta.url));
const RAIZ = resolve(AQUI, "../../..");
const MODO = process.argv[2];
const SAIDA = resolve(process.argv[3] ?? join(RAIZ, `.visual-expedicao-v2-${MODO}`));
const require = createRequire(import.meta.url);

if (!["baseline-lista", "poc"].includes(MODO)) {
  throw new Error("modo inválido: use baseline-lista ou poc");
}

function caminhoDoEsbuild() {
  const pnpm = join(RAIZ, "node_modules/.pnpm");
  const dir = readdirSync(pnpm).find((d) => d.startsWith("esbuild@"));
  if (!dir) throw new Error("esbuild não está em node_modules/.pnpm — rode `pnpm install`");
  return require.resolve(join(pnpm, dir, "node_modules/esbuild"));
}

const esbuild = require(caminhoDoEsbuild());
mkdirSync(SAIDA, { recursive: true });

const entry =
  MODO === "baseline-lista"
    ? join(AQUI, "baseline/bancada.tsx")
    : join(AQUI, "poc/bancada.tsx");

/** A chave pública do Google Maps vem do ambiente, nunca versionada. */
const chaveGoogle = (process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ?? "").trim();
const definicoes = {
  "process.env.NODE_ENV": '"production"',
  "process.env.NEXT_PUBLIC_SUPABASE_URL": "undefined",
  "process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY": "undefined",
  "process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY": JSON.stringify(chaveGoogle),
};

await esbuild.build({
  entryPoints: [entry],
  bundle: true,
  outdir: SAIDA,
  entryNames: "bancada",
  jsx: "automatic",
  format: "iife",
  platform: "browser",
  target: ["es2020"],
  tsconfig: join(RAIZ, "tsconfig.json"),
  define: definicoes,
  alias: {
    "next/link": join(AQUI, "baseline/link-stub.tsx"),
    "next/navigation": join(AQUI, "baseline/router-stub.ts"),
  },
  loader: { ".css": "css" },
  logLevel: "info",
});

// CSS do produto (Tailwind 4)
const postcss = require("postcss");
const tailwind = (await import("@tailwindcss/postcss")).default;
const globals = join(RAIZ, "app/globals.css");
// O CSS de produção tem `source(none)` e só varre app/components/lib/hooks.
// A bancada mora em tests/visual: acrescenta o @source só na compilação local,
// sem alterar o alcance do CSS publicado pelo produto.
const cssDaBancada = `${readFileSync(globals, "utf8")}\n@source "../tests/visual/expedicao-v2";\n`;
const compilado = await postcss([tailwind()]).process(cssDaBancada, {
  from: globals,
});
writeFileSync(join(SAIDA, "estilo.css"), compilado.css);

// Fontes locais (as mesmas do produto; em Next elas são servidas pelo next/font).
const FONTES = [
  "inter-latin-wght-normal.woff2",
  "ibm-plex-mono-latin-400-normal.woff2",
  "ibm-plex-mono-latin-500-normal.woff2",
];
for (const fonte of FONTES) {
  const origem = join(RAIZ, "public/fonts", fonte);
  if (existsSync(origem)) copyFileSync(origem, join(SAIDA, fonte));
}
writeFileSync(
  join(SAIDA, "fontes.css"),
  `@font-face{font-family:Inter;src:url(/inter-latin-wght-normal.woff2) format("woff2");font-weight:100 900;font-display:swap}
@font-face{font-family:"IBM Plex Mono";src:url(/ibm-plex-mono-latin-400-normal.woff2) format("woff2");font-weight:400;font-display:swap}
@font-face{font-family:"IBM Plex Mono";src:url(/ibm-plex-mono-latin-500-normal.woff2) format("woff2");font-weight:500;font-display:swap}
:root{--font-inter:Inter,system-ui,-apple-system,sans-serif;--font-mono:"IBM Plex Mono",ui-monospace,monospace}
`,
);

const titulo = MODO === "baseline-lista" ? "Bancada — Expedição atual (lista)" : "POC — Expedição v2 (mapa)";
writeFileSync(
  join(SAIDA, "bancada.html"),
  `<!doctype html>
<html lang="pt-BR" data-theme="light" style="color-scheme: light">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${titulo}</title>
    <link rel="stylesheet" href="fontes.css" />
    <link rel="stylesheet" href="estilo.css" />
    <link rel="stylesheet" href="bancada.css" />
  </head>
  <body class="min-h-screen bg-background text-text">
    <div id="raiz"></div>
    <script src="bancada.js"></script>
  </body>
</html>
`,
);

// Worker do MapLibre — copiado do pacote instalado, não de versão hardcoded.
const WORKER_SRC = join(RAIZ, "node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs");
if (!existsSync(WORKER_SRC)) throw new Error(`maplibre-gl worker não encontrado: ${WORKER_SRC}`);
copyFileSync(WORKER_SRC, join(SAIDA, "maplibre-gl-worker.mjs"));

console.log(`bancada ${MODO} pronta em ${SAIDA} (google key: ${chaveGoogle ? "presente via env" : "ausente"})`);
