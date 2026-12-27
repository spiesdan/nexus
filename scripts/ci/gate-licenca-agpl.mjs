#!/usr/bin/env node
// Gate de licença/AGPL do Nexus (repositório MIT) — G1/Z5/D-08.
// Bloqueia no spiesdan/nexus: arquivo/trecho com licença AGPL/GPL incompatível,
// pacote/dependência `@fleetbase/*` ou `fleetbase/*`, e campo license AGPL/restritivo
// em manifestos. Zona AGPL fica em spiesdan/nexus-expedicao (outro repo/CI/contexto Docker).
//
// Uso:
//   node scripts/ci/gate-licenca-agpl.mjs [--root <dir>] [--report <arquivo>]
//   node scripts/ci/gate-licenca-agpl.mjs --self-test
//
// --self-test cria fixtures em diretório temporário e exige: caso limpo passa;
// cada mutação proibida (arquivo AGPL, LICENSE AGPL, dependência @fleetbase,
// lockfile com @fleetbase, license AGPL em package.json) REPROVA; menção
// explicativa em documentação sem marcador de licença passa.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const SKIP_DIRS = new Set(['.git', 'node_modules', '.next', 'dist', 'coverage', '.turbo', '.vercel']);
const BINARY_EXT = /\.(png|jpe?g|gif|webp|ico|pdf|zip|gz|tgz|woff2?|ttf|eot|mp4|mp3|wasm|so|dylib|dll|exe|lockb)$/i;

// Texto de catálogo de QA que cita o critério (não é código/pacote). Qualquer outro
// arquivo com @fleetbase/ reprova.
const ALLOWLIST = [
  {
    path: 'scripts/ci/gate-licenca-agpl.mjs',
    reason: 'implementação do próprio gate contém os padrões de detecção e as fixtures do autoteste; revisada por PR',
  },
  {
    path: 'qa/expedicao-p1-g2/catalogo/casos-g2.json',
    reason: 'catálogo de QA cita o critério "varrer AGPL/@fleetbase" como texto de teste; não importa pacote',
  },
];

// Monta os literais por concatenação para o próprio script não casar consigo mesmo.
const SPDX_TAG = 'SPDX-License-' + 'Identifier:';
const AGPL_RE = new RegExp(SPDX_TAG + '\\s*[^\\n]*\\b(AGPL-[0-9.]+(?:-only|-or-later)?|GPL-2\\.0-only|GPL-3\\.0-only|SSPL-[0-9.]+)\\b', 'i');
const FULL_AGPL_RE = new RegExp('GNU AFFERO GENERAL PUBLIC LICENSE' + '\\s+Version\\s+3', 'i');
const FULL_GPL2_RE = new RegExp('GNU GENERAL PUBLIC LICENSE' + '\\s+Version\\s+2', 'i');

const RULES = [
  {
    id: 'agpl-spdx',
    desc: 'cabeçalho SPDX com AGPL/GPL incompatível',
    test: (text) => AGPL_RE.test(text),
  },
  {
    id: 'agpl-full-text',
    desc: 'texto integral da GNU AGPL/GPL',
    test: (text) => FULL_AGPL_RE.test(text) || FULL_GPL2_RE.test(text),
  },
  {
    id: 'fleetbase-package',
    desc: 'referência a pacote @fleetbase/* ou fleetbase/*',
    test: (text) => /(?:^|[^a-z0-9-])@fleetbase\/[a-z0-9._-]+/i.test(text) || /["']fleetbase\/[a-z0-9._-]+["']/i.test(text),
  },
];

const MANIFEST_NAMES = /^(package(-lock)?\.json|pnpm-lock\.yaml|composer(-dev)?\.json|composer\.lock)$/i;

function listFiles(root) {
  try {
    const out = execFileSync('git', ['-C', root, 'ls-files', '-z'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    if (out.length > 0) return out.split('\0').filter(Boolean);
  } catch { /* fora de git: varredura recursiva */ }
  const files = [];
  const walk = (dir, rel = '') => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (SKIP_DIRS.has(entry.name)) continue;
      const r = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(path.join(dir, entry.name), r);
      else if (entry.isFile()) files.push(r);
    }
  };
  walk(root);
  return files;
}

function scan(root) {
  const findings = [];
  const allowed = [];
  const files = listFiles(root);
  let scanned = 0;

  for (const rel of files) {
    if (BINARY_EXT.test(rel)) continue;
    const abs = path.join(root, rel);
    let stat;
    try { stat = fs.statSync(abs); } catch { continue; }
    if (!stat.isFile() || stat.size > 2 * 1024 * 1024) continue;
    let text;
    try { text = fs.readFileSync(abs, 'utf8'); } catch { continue; }
    scanned += 1;

    for (const rule of RULES) {
      if (!rule.test(text)) continue;
      // package/fleetbase só olha manifests, imports de código ou arquivos de licença;
      // menções em docs/README/CHANGELOG não reprovam (a menos que tenham marcador de licença).
      if (rule.id === 'fleetbase-package' && /\.(md|txt|rst)$/i.test(rel) && !MANIFEST_NAMES.test(path.basename(rel))) continue;
      const allow = ALLOWLIST.find((a) => a.path === rel);
      if (allow) {
        allowed.push({ file: rel, rule: rule.id, reason: allow.reason });
        continue;
      }
      const line = text.split('\n').findIndex((l) => rule.test(l)) + 1;
      findings.push({ file: rel, rule: rule.id, desc: rule.desc, line });
      break;
    }

    // Campo license em manifestos: AGPL/GPL-2.0-only/GPL-3.0-only/SSPL reprovam.
    if (MANIFEST_NAMES.test(path.basename(rel)) && /\.(json)$/i.test(rel) && rel !== 'pnpm-lock.yaml') {
      if (/"license"\s*:\s*[^\n]*\b(AGPL|GPL-2\.0-only|GPL-3\.0-only|SSPL)/i.test(text)) {
        const line = text.split('\n').findIndex((l) => /"license"\s*:\s*[^\n]*(AGPL|GPL-2\.0-only|GPL-3\.0-only|SSPL)/i.test(l)) + 1;
        findings.push({ file: rel, rule: 'license-field', desc: 'campo license AGPL/GPL restritivo em manifesto', line });
      }
    }
  }
  return { filesScanned: scanned, findings, allowed };
}

function printReport(result, root) {
  const lines = [];
  lines.push(`# Gate de licença/AGPL — spiesdan/nexus (MIT)`);
  lines.push(`root: ${root}`);
  lines.push(`arquivos varridos: ${result.filesScanned}`);
  lines.push(`achados (reprovam): ${result.findings.length}`);
  lines.push(`permitidos explícitos: ${result.allowed.length}`);
  for (const a of result.allowed) lines.push(`ALLOW ${a.file} [${a.rule}] — ${a.reason}`);
  for (const f of result.findings) lines.push(`FAIL ${f.file}:${f.line} [${f.rule}] ${f.desc}`);
  lines.push(result.findings.length === 0 ? 'RESULTADO: PASS (nenhum arquivo/trecho AGPL, GPL restritivo ou @fleetbase/*)' : 'RESULTADO: FAIL');
  return lines.join('\n');
}

function runSelfTest() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-agpl-gate-'));
  const cases = [
    { name: 'limpo', files: { 'package.json': '{"name":"x","license":"MIT"}', 'src/a.js': '// SPDX-License-Identifier: MIT\nexport const a = 1;\n', 'README.md': 'Menciona AGPL apenas como explicação da zona separada.' }, expectFail: false },
    { name: 'arquivo AGPL SPDX', files: { 'package.json': '{"name":"x"}', 'src/herdado.ts': '// ' + SPDX_TAG + ' ' + 'AGPL-3.0-or-later\nexport const x = 1;\n' }, expectFail: true, rule: 'agpl-spdx' },
    { name: 'LICENSE AGPL', files: { 'LICENSE': 'GNU AFFERO GENERAL PUBLIC LICENSE\nVersion 3, 19 November 2007\n' }, expectFail: true, rule: 'agpl-full-text' },
    { name: 'dependência @fleetbase em package.json', files: { 'package.json': '{"dependencies":{"@fleetbase/core-api":"1.0.0"}}' }, expectFail: true, rule: 'fleetbase-package' },
    { name: 'import @fleetbase em código', files: { 'app/x.ts': "import x from '@fleetbase/fleetops';\n" }, expectFail: true, rule: 'fleetbase-package' },
    { name: 'lockfile com @fleetbase', files: { 'pnpm-lock.yaml': "importers:\n  .:\n    dependencies:\n      '@fleetbase/registry-bridge': 1.0.0\n" }, expectFail: true, rule: 'fleetbase-package' },
    { name: 'license AGPL em package.json', files: { 'package.json': '{"name":"x","license":"AGPL-3.0-or-later"}' }, expectFail: true, rule: 'license-field' },
    { name: 'composer fleetbase', files: { 'composer.json': '{"require":{"fleetbase/core-api":"^2.0"}}' }, expectFail: true, rule: 'fleetbase-package' },
  ];
  const errors = [];
  for (const c of cases) {
    const dir = path.join(tmp, c.name.replace(/[^a-z0-9]+/gi, '-'));
    fs.mkdirSync(dir, { recursive: true });
    for (const [rel, content] of Object.entries(c.files)) {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), content);
    }
    // sem git no fixture: listFiles faz varredura recursiva
    const result = scan(dir);
    const failed = result.findings.length > 0;
    if (failed !== c.expectFail) {
      errors.push(`caso "${c.name}": esperado ${c.expectFail ? 'FAIL' : 'PASS'}, obtido ${failed ? 'FAIL' : 'PASS'}`);
    } else if (c.expectFail && c.rule && !result.findings.some((f) => f.rule === c.rule)) {
      errors.push(`caso "${c.name}": falhou por regra errada (${result.findings.map((f) => f.rule).join(',')}), esperada ${c.rule}`);
    }
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  if (errors.length) {
    console.error('AUTOTESTE DO GATE AGPL FALHOU:\n - ' + errors.join('\n - '));
    process.exit(1);
  }
  console.log(`AUTOTESTE DO GATE AGPL OK: ${cases.filter((c) => c.expectFail).length} mutações proibidas reprovam; fixture limpa passa.`);
}

const argv = process.argv.slice(2);
if (argv.includes('--self-test')) {
  runSelfTest();
  process.exit(0);
}
const rootArg = argv.indexOf('--root');
const root = path.resolve(rootArg >= 0 ? argv[rootArg + 1] : process.cwd());
const reportArg = argv.indexOf('--report');
const result = scan(root);
const report = printReport(result, root);
console.log(report);
if (reportArg >= 0 && argv[reportArg + 1]) fs.writeFileSync(argv[reportArg + 1], report + '\n');
process.exit(result.findings.length === 0 ? 0 : 1);
