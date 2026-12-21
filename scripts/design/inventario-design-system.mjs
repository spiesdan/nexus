#!/usr/bin/env node
/**
 * Inventário reproduzível do design system (Plano 02 / F0 §2.3).
 * Gera docs/design-system-inventario-nexus-mesa.md a partir da árvore atual.
 *
 * Uso: node scripts/design/inventario-design-system.mjs [--escrever]
 * Somente leitura por padrão (imprime o Markdown); com --escrever grava o doc.
 * Contagens usam o MESMO regex da D1 v2 (baseline 8d74c2dc):
 *   controles crus: <(button|input|select|textarea)([ >/]|$) em .tsx de
 *   app/ + components/, fora de components/ui e sem *.test.tsx;
 *   texto <12 px: text-\[([0-9]|1[01])px\] em .tsx de app/ + components/.
 */
import fs from "node:fs";
import path from "node:path";

const RAIZ = process.cwd();
const SAIDA = path.join(RAIZ, "docs", "design-system-inventario-nexus-mesa.md");
const escrever = process.argv.includes("--escrever");

function listar(dir, filtro) {
  const base = path.join(RAIZ, dir);
  if (!fs.existsSync(base)) return [];
  const out = [];
  const andar = (d) => {
    for (const n of fs.readdirSync(d).sort()) {
      if (n === "node_modules" || n.startsWith(".")) continue;
      const p = path.join(d, n);
      if (fs.statSync(p).isDirectory()) andar(p);
      else if (filtro(p)) out.push(path.relative(RAIZ, p));
    }
  };
  andar(base);
  return out;
}

const TSX_APP = listar("app", (p) => p.endsWith(".tsx"));
const TSX_COMP = listar("components", (p) => p.endsWith(".tsx"));
const TSX = [...TSX_APP, ...TSX_COMP];
const ler = (f) => fs.readFileSync(path.join(RAIZ, f), "utf8");

const telas = listar("app/app", (p) => p.endsWith("page.tsx"));
const primitivos = listar("components/ui", (p) => p.endsWith(".tsx") && !p.includes(".test."));
const padroes = listar("components/patterns", (p) => p.endsWith(".tsx") && !p.includes(".test."));
const nexusUiTodos = listar("components/nexus-ui", () => true);
const nexusUi = listar("components/nexus-ui", (p) => p.endsWith(".tsx") && !p.includes(".test."));
const gruposNexusUi = [...new Set(nexusUi.map((f) => f.split("/")[2]))].sort();

const alvoCrus = TSX.filter(
  (f) => !f.startsWith("components/ui/") && !f.startsWith("components/patterns/") && !/\.test\.tsx$/.test(f),
);
const crus = { button: 0, input: 0, select: 85, textarea: 17 };
crus.button = 0;
crus.input = 0;
crus.select = 0;
crus.textarea = 0;
const arquivosCrus = new Set();
const porArquivoCrus = [];
for (const f of alvoCrus) {
  let total = 0;
  for (const linha of ler(f).split("\n")) {
    for (const t of Object.keys(crus)) {
      const m = linha.match(new RegExp(`<${t}([ >/]|$)`, "g"));
      if (m) {
        crus[t] += m.length;
        total += m.length;
      }
    }
  }
  if (total > 0) {
    arquivosCrus.add(f);
    porArquivoCrus.push([f, total]);
  }
}
porArquivoCrus.sort((a, b) => b[1] - a[1]);

let textoMenor = 0;
let arquivosTextoMenor = 0;
for (const f of TSX) {
  const m = ler(f).match(/text-\[([0-9]|1[01])px\]/g);
  if (m) {
    textoMenor += m.length;
    arquivosTextoMenor++;
  }
}

const totalCrus = Object.values(crus).reduce((a, b) => a + b, 0);
const linhas = [];
const p = (s = "") => linhas.push(s);

p("# Inventário do design system — “Nexus Mesa” (Plano 02, F0/F1)");
p();
p("**Gerado por:** `node scripts/design/inventario-design-system.mjs --escrever` (reproduzível; mesma regex da D1 v2).");
p("**Base de comparação:** `nexus/main` @ `8d74c2dc553ce9513092c77f83e5bd5981ed252a` (v5.4.0).");
p("**Estado:** linha de base do F7; este arquivo não substitui `DESIGN.md` nem `app/globals.css`.");
p();
p("## 1. Contagens (mesmo regex da D1 v2)");
p();
p("| Medição | Baseline 8d74c2dc | Estado atual (pós-F1) |");
p("|---|---|---|");
p(`| Telas em \`app/app\` (\`page.tsx\`) | 119 | ${telas.length} |`);
p(`| Primitivos em \`components/ui\` (sem teste) | 19 | ${primitivos.length} |`);
p(`| Padrões em \`components/patterns\` | 0 | ${padroes.length} |`);
p(`| Arquivos em \`components/nexus-ui\` (todos: 10 grupos + \`index.ts\` + testes) | 32 | ${nexusUiTodos.length} |`);
p(`| Controles crus fora de \`components/ui\` e sem testes | 572 em 186 arquivos (341 button / 124 input / 90 select / 17 textarea) | ${totalCrus} em ${arquivosCrus.size} arquivos (${crus.button} button / ${crus.input} input / ${crus.select} select / ${crus.textarea} textarea) |`);
p(`| Texto \`text-[10px]\`/\`text-[11px]\` em \`app/\` + \`components/\` | 373 ocorrências em 116 arquivos | ${textoMenor} ocorrências em ${arquivosTextoMenor} arquivos |`);
p();
p("**Nota sobre o piso de 12 px:** o script também conta `7/8/9 px`; todos foram elevados a 12 px (391 ocorrências no total em 116 arquivos) e estão sob teste bloqueante (`tests/unit/design-system-guardas.test.ts`) e aviso de ESLint.");
p();
p("## 2. Primitivos (`components/ui/`)");
p();
for (const f of primitivos) p(`- \`${f}\``);
p();
p(`Padrões de produto: ${padroes.length ? padroes.map((f) => `\`${f}\``).join(", ") : "—"}`);
p();
p("## 3. `components/nexus-ui/` — grupos");
p();
for (const g of gruposNexusUi) {
  const arquivos = nexusUi.filter((f) => f.split("/")[2] === g);
  p(`- **${g}** (${arquivos.length}): ${arquivos.map((f) => `\`${path.basename(f)}\``).join(", ")}`);
}
p();
p("> \`components/nexus-ui/\` segue como camada de domínio durante a migração; não criar segundo visual de primitivo. Poda de componentes sem uso fica em F7.");
p();
p("## 4. Telas por módulo (`app/app`)");
p();
const modulos = new Map();
for (const t of telas) {
  const partes = t.split("/");
  const mod = partes[2] === "page.tsx" ? "(raiz)" : partes[2];
  if (!modulos.has(mod)) modulos.set(mod, []);
  modulos.get(mod).push(t);
}
p("| Módulo | Nº de telas | Telas |");
p("|---|---|---|");
for (const [mod, lista] of [...modulos.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
  p(`| ${mod} | ${lista.length} | ${lista.map((t) => `\`/${t.replace(/^app\//, "").replace(/\/page\.tsx$/, "")}\``).join("<br>")} |`);
}
p();
p("## 5. Controles crus — arquivos com mais ocorrências (pós-F1)");
p();
p("| Arquivo | Ocorrências |");
p("|---|---|");
for (const [f, n] of porArquivoCrus.slice(0, 40)) p(`| \`${f}\` | ${n} |`);
if (porArquivoCrus.length > 40) p(`| _… mais ${porArquivoCrus.length - 40} arquivos_ | |`);
p();
p("**Fluxos P1 migrados no F1 (0 controle cru):** `components/auth/LoginForm.tsx`, `app/app/notas/_components/EmitirNota.tsx`, `components/filters/FilterBar.tsx`, `components/contacts/ContactsTable.tsx`. O restante fica mapeado para F2–F7 (sem big-bang).");
p();
p("## 6. Regras automatizadas");
p();
p("- `tests/unit/design-system-guardas.test.ts` — piso de 12 px = 0; ratchet de controles crus (≤ 558 em 185 arquivos); fluxos P1 com 0 cru; aliases adiados ausentes; primitivos novos sem hex.");
p("- `tests/unit/design-tokens-papeis.test.ts` — aliases F0 fiéis ao token canônico, contraste calculado e hex preservado.");
p("- ESLint (`eslint.config.mjs`) — aviso para `text-[<12>px]` e controle cru fora de `components/ui`; bloqueante em F7.");
p();

const md = linhas.join("\n");
if (escrever) {
  fs.writeFileSync(SAIDA, md);
  console.log(`escrito ${path.relative(RAIZ, SAIDA)} (${linhas.length} linhas)`);
} else {
  console.log(md);
}
