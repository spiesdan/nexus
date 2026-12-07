import { createRequire } from "node:module";
import { writeFileSync, readFileSync, readdirSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const AQUI = dirname(fileURLToPath(import.meta.url));
const RAIZ = resolve(AQUI, "../../..");
const SAIDA = resolve(process.argv[2] ?? join(RAIZ, ".visual-cidades"));
const require = createRequire(import.meta.url);
const pnpm = join(RAIZ, "node_modules/.pnpm");
const dir = readdirSync(pnpm).find((d) => d.startsWith("esbuild@"));
if (!dir) throw new Error("esbuild ausente");
const esbuild = require(require.resolve(join(pnpm, dir, "node_modules/esbuild")));
mkdirSync(SAIDA, { recursive: true });
await esbuild.build({
  entryPoints: [join(AQUI, "bancada.tsx")],
  bundle: true, outdir: SAIDA, entryNames: "bancada", jsx: "automatic",
  format: "iife", platform: "browser", target: ["es2020"],
  tsconfig: join(RAIZ, "tsconfig.json"),
  define: { "process.env.NODE_ENV": '"production"', "process.env.NEXT_PUBLIC_SUPABASE_URL": "undefined", "process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY": "undefined" },
  alias: { "next/navigation": join(AQUI, "router-stub.ts"), "next/link": join(AQUI, "link-stub.tsx") },
  loader: { ".css": "css" }, logLevel: "info",
});
const postcss = require("postcss");
const tailwind = (await import("@tailwindcss/postcss")).default;
const globals = join(RAIZ, "app/globals.css");
const compilado = await postcss([tailwind()]).process(readFileSync(globals, "utf8"), { from: globals });
writeFileSync(join(SAIDA, "estilo.css"), compilado.css);
writeFileSync(join(SAIDA, "bancada.html"), `<!doctype html><html lang="pt-BR" data-theme="dark"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width, initial-scale=1"/><link rel="stylesheet" href="estilo.css"/></head><body class="bg-background text-text"><div id="raiz"></div><script src="bancada.js"></script></body></html>`);
console.log("bancada pronta em", SAIDA);
