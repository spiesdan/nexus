/**
 * BUILD DA BANCADA DOS PINOS v2 — esbuild para o JS, Tailwind para o CSS.
 *
 *     node tests/visual/pinos/build.mjs /caminho/de/saida
 *
 * Sem Next, sem Supabase, sem banco: o mesmo componente de produção roda com
 * dado sintético. É o que permite o print "antes/depois" sem depender da VPS.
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
const SAIDA = resolve(process.argv[2] ?? join(RAIZ, ".visual-pinos"));
const require = createRequire(import.meta.url);

function caminhoDoEsbuild() {
  const pnpm = join(RAIZ, "node_modules/.pnpm");
  const dir = readdirSync(pnpm).find((d) => d.startsWith("esbuild@"));
  if (!dir) throw new Error("esbuild não está em node_modules/.pnpm — rode `pnpm install`");
  return require.resolve(join(pnpm, dir, "node_modules/esbuild"));
}

const esbuild = require(caminhoDoEsbuild());
mkdirSync(SAIDA, { recursive: true });

await esbuild.build({
  entryPoints: [join(AQUI, "bancada.tsx")],
  bundle: true,
  outdir: SAIDA,
  entryNames: "bancada",
  jsx: "automatic",
  format: "iife",
  platform: "browser",
  target: ["es2020"],
  tsconfig: join(RAIZ, "tsconfig.json"),
  define: {
    "process.env.NODE_ENV": '"production"',
    "process.env.NEXT_PUBLIC_SUPABASE_URL": "undefined",
    "process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY": "undefined",
  },
  loader: { ".css": "css" },
  logLevel: "info",
});

const postcss = require("postcss");
const tailwind = (await import("@tailwindcss/postcss")).default;
const globals = join(RAIZ, "app/globals.css");
const compilado = await postcss([tailwind()]).process(readFileSync(globals, "utf8"), {
  from: globals,
});
writeFileSync(join(SAIDA, "estilo.css"), compilado.css);

writeFileSync(
  join(SAIDA, "bancada.html"),
  `<!doctype html>
<html lang="pt-BR" data-theme="dark" style="color-scheme: dark">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Pinos do mapa — v2</title>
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

const WORKER_SRC = join(RAIZ, "node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs");
if (!existsSync(WORKER_SRC)) throw new Error(`worker não encontrado: ${WORKER_SRC}`);
copyFileSync(WORKER_SRC, join(SAIDA, "maplibre-gl-worker.mjs"));

console.info(`bancada pronta em ${SAIDA}`);
