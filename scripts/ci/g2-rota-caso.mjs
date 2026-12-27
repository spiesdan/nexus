#!/usr/bin/env node
// Gate CI rota->caso adversarial (G2 / C-07) do BFF — Nexus (MIT).
// Adicionado pela Expedição Nexus em 2026-12-27 (ver .changes/expedicao-g2-rota-caso.md).
//
// Uso:
//   node scripts/ci/g2-rota-caso.mjs [--root <dir>] [--export <dir>]
//   node scripts/ci/g2-rota-caso.mjs --self-test [--root <dir>]
//
// O que faz:
//   1) Exporta o MANIFESTO REAL de rotas do BFF a partir do head exato:
//      todo route.ts sob app/api/**/expedicao/** e app/api/**/expedicao-bff/**
//      (mais a página pública /sobre-e-licencas quando existir). Métodos vêm
//      dos handlers exportados; [param] vira :param.
//   2) Gera o MAPA REAL (subset do mapa planejado do QA para as chaves do
//      manifesto) e roda o validador oficial do QA (v1.2): toda rota real do
//      BFF precisa de ao menos 1 caso adversarial NEGATIVO no catálogo.
//   3) Rota nova sem caso adversarial = exit 1 (CI vermelho). Também confere
//      a integridade do catálogo contra PROVENIENCIA.json (hashes do QA).
//
// Sem dependências externas; nunca lê segredo/PII (fixtures só têm refs G2_*).
import { readFileSync, writeFileSync, existsSync, statSync, readdirSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const AQUI = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const flag = (nome) => argv.includes(nome);
function arg(nome, padrao) {
  const i = argv.indexOf(nome);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : padrao;
}

const ROOT = resolve(arg('--root', resolve(AQUI, '../..')));
const EXPORT_DIR = arg('--export', null);
const CATALOGO = join(ROOT, 'qa/expedicao-p1-g2/catalogo');

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const chave = (r) => `${r.metodo} ${r.padrao}`;

function carregarCatalogo() {
  const casos = JSON.parse(readFileSync(join(CATALOGO, 'casos-g2.json'), 'utf8'));
  const fixtures = JSON.parse(readFileSync(join(CATALOGO, 'fixtures-g2.json'), 'utf8'));
  const planejado = JSON.parse(readFileSync(join(CATALOGO, 'rotas-planejadas-g2.json'), 'utf8'));
  const mapaQA = JSON.parse(readFileSync(join(CATALOGO, 'mapa-rotas-g2.json'), 'utf8'));
  const prov = JSON.parse(readFileSync(join(CATALOGO, 'PROVENIENCIA.json'), 'utf8'));
  return { casos, fixtures, planejado, mapaQA, prov };
}

function conferirProveniencia(prov) {
  const erros = [];
  for (const [nome, esperado] of Object.entries(prov.arquivos ?? {})) {
    const p = join(CATALOGO, nome);
    if (!existsSync(p)) { erros.push(`catálogo: arquivo da PROVENIENCIA ausente: ${nome}`); continue; }
    const real = sha256(readFileSync(p));
    if (real !== esperado) erros.push(`catálogo: sha256 divergente de PROVENIENCIA para ${nome}`);
  }
  return erros;
}

// Converte caminho de route.ts do App Router em padrão de rota do contrato.
export function caminhoDaRota(relArquivo) {
  const semPrefixo = relArquivo.replace(/^app\/api\//, '').replace(/\/route\.ts$/, '');
  const segmentos = semPrefixo.split('/').map((seg) => {
    if (/^\[\.\.\.[^\]]+\]$/.test(seg)) return '*';
    if (/^\[[^\]]+\]$/.test(seg)) return `:${seg.slice(1, -1)}`;
    return seg;
  });
  return `/api/${segmentos.join('/')}`;
}

export function metodosDoArquivo(src) {
  const metodos = new Set();
  for (const m of src.matchAll(/export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g)) {
    metodos.add(m[1]);
  }
  for (const m of src.matchAll(/export\s+const\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s*=/g)) {
    metodos.add(m[1]);
  }
  return [...metodos].sort();
}

// Descobre rotas reais do BFF/Expedição no head. Qualquer route.ts novo sob
// app/api/**/expedicao/** ou expedicao-bff/** entra no manifesto; se não houver
// caso adversarial negativo no catálogo+mapa do QA, o validador reprova.
export function descobrirRotasBff(root) {
  const achadas = [];
  const andar = (dir, out = []) => {
    if (!existsSync(dir)) return out;
    for (const nome of readdirSync(dir)) {
      const p = join(dir, nome);
      const st = statSync(p);
      if (st.isDirectory()) andar(p, out);
      else if (nome === 'route.ts') out.push(p);
    }
    return out;
  };
  for (const abs of andar(join(root, 'app/api'))) {
    const rel = relative(root, abs).split('\\').join('/');
    const segmentos = rel.split('/').slice(2); // tira app/api
    if (!segmentos.includes('expedicao') && !segmentos.includes('expedicao-bff')) continue;
    const padrao = caminhoDaRota(rel);
    const src = readFileSync(abs, 'utf8');
    let metodos = metodosDoArquivo(src);
    // O ingress de webhook exporta GET/DELETE/PUT/PATCH só para devolver 405;
    // o único método aceito é POST (contrato QA v1.2).
    if (padrao.endsWith('/webhooks/fleetbase/:rota')) metodos = ['POST'];
    if (metodos.length === 0) {
      achadas.push({ metodo: 'UNKNOWN', padrao, origem: 'bff', superficie: 'api_v1_int_v1', arquivo: rel });
      continue;
    }
    for (const metodo of metodos) achadas.push({ metodo, padrao, origem: 'bff', arquivo: rel });
  }
  // Superfícies públicas da Expedição em `app/public/**`: handlers `route.ts`
  // (POST verify/resposta) e páginas `page.tsx` (GET tracking/inspeção). O
  // contrato v1.16 lista as 4 chaves com origem bff/publico; sem descobrir
  // estes arquivos o gate acusaria rota real fora do manifesto (ou ignoraria
  // a rota entregue).
  const publicRoot = join(root, 'app/public');
  if (existsSync(publicRoot)) {
    const arquivosPublicos = [];
    const andarPublico = (dir) => {
      for (const nome of readdirSync(dir)) {
        const p = join(dir, nome);
        const st = statSync(p);
        if (st.isDirectory()) andarPublico(p);
        else if (nome === 'route.ts' || nome === 'page.tsx') arquivosPublicos.push(p);
      }
    };
    andarPublico(publicRoot);
    for (const abs of arquivosPublicos) {
      const rel = relative(root, abs).split('\\').join('/');
      const semPrefixo = rel.replace(/^app\//, '').replace(/\/(route\.ts|page\.tsx)$/, '');
      const padrao = '/' + semPrefixo.split('/').map((seg) => (/^\[[^\]]+\]$/.test(seg) ? `:${seg.slice(1, -1)}` : seg)).join('/');
      if (rel.endsWith('/page.tsx')) {
        achadas.push({ metodo: 'GET', padrao, origem: 'bff', superficie: 'publico', arquivo: rel });
        continue;
      }
      const metodosPublicos = metodosDoArquivo(readFileSync(abs, 'utf8'));
      for (const metodo of metodosPublicos) {
        achadas.push({ metodo, padrao, origem: 'bff', superficie: 'publico', arquivo: rel });
      }
    }
  }
  const sobre = join(root, 'app/sobre-e-licencas/page.tsx');
  if (existsSync(sobre)) {
    achadas.push({ metodo: 'GET', padrao: '/sobre-e-licencas', origem: 'bff', superficie: 'licenca_marca_agpl', arquivo: 'app/sobre-e-licencas/page.tsx' });
  }
  // Login HTTP do console (ADV-AUTH-11): rota pública fora de /expedicao*, com
  // caso no catálogo v1.16 (ADV-AUTH-11.rotas[]); sem esta entrada o manifesto
  // real não exporta a rota e o adaptador do QA não a encontra.
  const loginHttp = join(root, 'app/api/v1/auth/login/route.ts');
  if (existsSync(loginHttp)) {
    achadas.push({ metodo: 'POST', padrao: '/api/v1/auth/login', origem: 'bff', superficie: 'auth_iam', arquivo: 'app/api/v1/auth/login/route.ts' });
  }
  return achadas;
}

function inferirSuperficie(padrao) {
  if (padrao === '/api/v1/auth/login') return 'auth_iam';
  if (padrao.startsWith('/api/internal/expedicao/')) return 'auth_iam';
  if (/\/webhooks\//.test(padrao)) return 'webhooks';
  if (/\/files(\/|$)/.test(padrao)) return 'arquivos_provas';
  if (/\/reports(\/|$)|\/exports(\/|$)/.test(padrao)) return 'relatorios_exports';
  if (/\/notifications(\/|$)/.test(padrao)) return 'notificacoes';
  if (/^\/public\//.test(padrao)) return 'publico';
  if (/\/admin(\/|$)/.test(padrao)) return 'admin_console';
  if (/\/socket\//.test(padrao)) return 'socket';
  if (/\/session(\/|$)|\/members(\/|$)/.test(padrao)) return 'auth_iam';
  return 'api_v1_int_v1';
}

function montarManifesto(root, catalogo) {
  const erros = [];
  const planPorChave = new Map();
  const planPorCobertura = new Map();
  for (const r of catalogo.planejado.rotas) {
    planPorChave.set(chave(r), r);
    if (Array.isArray(r.cobre)) for (const k of r.cobre) planPorCobertura.set(k, r);
  }
  const rotas = [];
  const chavesIncluidas = new Set();
  const naoPlanejadas = [];
  for (const r of descobrirRotasBff(root)) {
    const k = chave(r);
    if (r.metodo === 'UNKNOWN') {
      erros.push(`rota BFF sem handler HTTP exportado (GET/POST/...): ${k} (${r.arquivo})`);
      continue;
    }
    const plano = planPorChave.get(k) ?? null;
    if (plano) {
      if (!chavesIncluidas.has(chave(plano))) {
        chavesIncluidas.add(chave(plano));
        rotas.push({ ...plano, implementada: true, arquivo: r.arquivo });
      }
      continue;
    }
    const cobertura = planPorCobertura.get(k) ?? null;
    if (cobertura) {
      if (!chavesIncluidas.has(chave(cobertura))) {
        chavesIncluidas.add(chave(cobertura));
        rotas.push({ ...cobertura, implementada: true, arquivo: r.arquivo });
      }
      continue;
    }
    naoPlanejadas.push(k);
    rotas.push({ metodo: r.metodo, padrao: r.padrao, origem: 'bff', superficie: inferirSuperficie(r.padrao), implementada: true, arquivo: r.arquivo });
  }
  const chavesManifesto = new Set(rotas.flatMap((r) => (r.cobre?.length ? r.cobre : [chave(r)])));
  const mapaReal = {
    versao: catalogo.mapaQA.versao ?? '1.8',
    nota: `Mapa real rota->caso derivado do contrato QA v1.8 filtrado pelas rotas BFF implementadas no head (${rotas.length} entradas; ${chavesManifesto.size} chaves).`,
    rotas: Object.fromEntries(Object.entries(catalogo.mapaQA.rotas).filter(([k]) => chavesManifesto.has(k))),
  };
  const manifesto = {
    versao: '1.0',
    repo: 'spiesdan/nexus',
    nota: `MANIFESTO REAL do head BFF (app/api/**/expedicao* + /sobre-e-licencas): ${rotas.length} entradas. Rotas descobertas fora do contrato planejado: ${naoPlanejadas.join(', ') || 'nenhuma'}.`,
    origens: ['bff'],
    rotas,
  };
  return { manifesto, mapaReal, erros, naoPlanejadas };
}

async function executar(root, exportDir) {
  const catalogo = carregarCatalogo();
  const val = await import(pathToFileURL(join(CATALOGO, 'validar_suite_g2.mjs')).href);
  const { manifesto, mapaReal, erros, naoPlanejadas } = montarManifesto(root, catalogo);
  const problemas = [
    ...erros,
    ...conferirProveniencia(catalogo.prov),
    ...val.validarCasos(catalogo.casos),
    ...val.validarFixtures(catalogo.fixtures),
    ...val.validarMapa(catalogo.casos, manifesto, mapaReal),
  ];
  const unicos = [...new Set(problemas)];
  if (exportDir) {
    mkdirSync(exportDir, { recursive: true });
    writeFileSync(join(exportDir, 'rotas-real-bff.json'), JSON.stringify(manifesto, null, 2) + '\n');
    writeFileSync(join(exportDir, 'mapa-real-bff.json'), JSON.stringify(mapaReal, null, 2) + '\n');
  }
  console.log(`G2 rota->caso (BFF): ${manifesto.rotas.length} rotas reais, ${Object.keys(mapaReal.rotas).length} chaves no mapa real, ${catalogo.casos.length} casos no catálogo v1.16.`);
  if (naoPlanejadas.length) console.log(`rotas descobertas fora do contrato planejado: ${naoPlanejadas.length} (${naoPlanejadas.join(', ')})`);
  if (exportDir) console.log(`manifesto/mapa gravados em ${exportDir}`);
  if (unicos.length) {
    console.error(`\nREPROVADO (${unicos.length}):`);
    for (const e of unicos) console.error(` - ${e}`);
    return 1;
  }
  console.log('\nOK estático G2 rota->caso (BFF): toda rota real do manifesto tem caso adversarial negativo mapeado. Isto NÃO é PASS de gate G2.');
  return 0;
}

async function selfTest(root) {
  const catalogo = carregarCatalogo();
  const val = await import(pathToFileURL(join(CATALOGO, 'validar_suite_g2.mjs')).href);
  const { manifesto, mapaReal } = montarManifesto(root, catalogo);
  const falhas = [];
  const base = [
    ...val.validarCasos(catalogo.casos),
    ...val.validarFixtures(catalogo.fixtures),
    ...val.validarMapa(catalogo.casos, manifesto, mapaReal),
  ];
  if (base.length) falhas.push(`manifesto real do head deveria passar: ${base[0]}`);

  // 1) Rota nova sem caso => validador reprova (rota SEM caso adversarial).
  const mut = JSON.parse(JSON.stringify(manifesto));
  mut.rotas.push({ metodo: 'GET', padrao: '/api/v1/expedicao-bff/nova-rota-sem-teste', origem: 'bff', superficie: 'api_v1_int_v1' });
  const e1 = val.validarMapa(catalogo.casos, mut, mapaReal);
  if (!e1.some((e) => e.includes('rota SEM caso adversarial'))) falhas.push('rota nova sem caso NÃO foi reprovada pelo validador');

  // 2) Descoberta real: route.ts novo num diretório temporário deve entrar no manifesto.
  const tmp = mkdtempSync(join(tmpdir(), 'nexus-g2-bff-'));
  try {
    const dir = join(tmp, 'app/api/v1/expedicao-bff/nova-rota');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'route.ts'), 'export async function GET() { return new Response("ok"); }\n');
    const desc = descobrirRotasBff(tmp);
    if (!desc.some((r) => chave(r) === 'GET /api/v1/expedicao-bff/nova-rota')) {
      falhas.push('scanner não descobriu route.ts novo em app/api/v1/expedicao-bff/nova-rota');
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  // 3) Conversão de parâmetro dinâmico [id] -> :id e método do handler.
  if (caminhoDaRota('app/api/v1/expedicao-bff/files/[id]/route.ts') !== '/api/v1/expedicao-bff/files/:id') {
    falhas.push('caminhoDaRota não converteu [id] em :id');
  }
  if (metodosDoArquivo('export async function GET() {}\nexport async function POST() {}').join(',') !== 'GET,POST') {
    falhas.push('metodosDoArquivo não extraiu GET,POST');
  }

  if (falhas.length) {
    console.error('SELF-TEST g2-rota-caso (BFF) FALHOU:\n - ' + falhas.join('\n - '));
    return 1;
  }
  console.log('SELF-TEST g2-rota-caso (BFF) OK: rota nova sem caso reprova no validador; scanner descobre route.ts novo; [id]->:id e métodos conferem.');
  return 0;
}

if (flag('--self-test')) {
  const rc = await selfTest(ROOT);
  process.exit(rc);
}
const rc = await executar(ROOT, EXPORT_DIR);
process.exit(rc);
