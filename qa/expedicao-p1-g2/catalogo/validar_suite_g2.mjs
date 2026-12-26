#!/usr/bin/env node
// Validador v1.2 do catálogo adversarial G2 (C-07) — QA Expedição P1.
// v1.2: além de rota→caso, exige a reciprocidade caso→mapa para toda rota do manifesto:
//       todo caso da mesma superfície que declara a chave em rotas[] precisa estar no mapa[chave].
// Uso:
//   node validar_suite_g2.mjs                     # validação estática (NÃO é PASS; --gate é o único modo de veredito)
//   node validar_suite_g2.mjs --gate --rodada <dir> --rotas <manifesto-real.json> --mapa <mapa-real.json>
//   node validar_suite_g2.mjs --self-test
// Opções: --rotas --mapa --casos --fixtures --rodada --gate --self-test
// Sem dependências externas. Não imprime segredos (fixtures só têm refs G2_*).
import { readFileSync, writeFileSync, existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join, resolve, relative, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";

const AQUI = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
function arg(nome, padrao) {
  const i = args.indexOf(nome);
  return i >= 0 && args[i + 1] ? args[i + 1] : padrao;
}
function flag(nome) { return args.includes(nome); }
const caminhoCasos = resolve(arg("--casos", join(AQUI, "casos-g2.json")));
const caminhoRotas = resolve(arg("--rotas", join(AQUI, "rotas-planejadas-g2.json")));
const caminhoMapa = resolve(arg("--mapa", join(AQUI, "mapa-rotas-g2.json")));
const caminhoFixtures = resolve(arg("--fixtures", join(AQUI, "fixtures-g2.json")));
const caminhoRodada = arg("--rodada", null);

export const SUPERFICIES_OBRIGATORIAS = [
  "api_v1_int_v1", "auth_iam", "driver_customer", "webhooks", "arquivos_provas",
  "relatorios_exports", "jobs_fila_scheduler", "socket", "notificacoes", "publico",
  "gate_publicacao", "admin_console", "config_egress_auditoria", "licenca_marca_agpl",
];
const STATUS_VALIDOS = new Set(["PENDENTE", "NAO_MEDIDO", "PASS", "FAIL"]);
const TIPOS = new Set(["negativo", "positivo", "readiness"]);
const CAMPOS = ["id", "superficie", "tipo", "verbo", "alvo", "ator", "acao", "esperado", "efeito", "parecer", "status", "rotas"];
const RE_HEAD = /^[0-9a-f]{40}$/;
const RE_DATA = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
const RE_ID = /^(?:ADV-[A-Z0-9]+-(?:P?\d+|[A-Z0-9]+)|T2-READY-\d+)$/;
const DOMINIOS_FIXTURE = [
  "orders", "manifests_stops_events", "proofs_proof_files", "positions", "vehicles_trailers_documents",
  "issues", "fuel_reports", "inspection_forms_submissions", "reports_exports", "chat_channels_messages",
  "notifications", "webhook_endpoints", "settings", "tracking_publico",
];
const TIPOS_TOKEN = ["api_key", "driver_token", "customer_token", "personal_token", "sessao_console"];
const REFS_OBRIGATORIAS = [
  "G2_API_KEY_A", "G2_API_KEY_B", "G2_DRIVER_TOKEN_A1", "G2_CUSTOMER_TOKEN_A1",
  "G2_PERSONAL_TOKEN_A_MANAGER", "G2_CONSOLE_SESSION_A", "G2_PLATFORM_TOKEN_OPS",
  "G2_PERSONAL_TOKEN_SUSPENSA", "G2_API_KEY_SUSPENSA", "G2_CONSOLE_SESSION_SUSPENSA", "G2_DRIVER_TOKEN_SUSPENSA",
  "G2_IDEMPOTENCY_KEY", "G2_DRIVER_NDM_DEVICE", "G2_JWT_KID_OLD", "G2_WEBHOOK_SECRET_ARCHIVED",
  "G2_EXPIRED_TOKEN", "G2_PUBLIC_PIN_BRUTEFORCE",
];

export function validarCasos(casos) {
  const erros = [];
  if (!Array.isArray(casos) || casos.length === 0) return ["catálogo vazio ou não é array"];
  const ids = new Set();
  const porSuperficie = new Map();
  for (const c of casos) {
    const rotulo = c?.id ?? "<sem id>";
    for (const campo of CAMPOS) {
      const v = c[campo];
      if (v === undefined || v === null || v === "") erros.push(`${rotulo}: campo obrigatório ausente: ${campo}`);
    }
    if (typeof c.id === "string") { if (ids.has(c.id)) erros.push(`id duplicado: ${c.id}`); ids.add(c.id); }
    if (!RE_ID.test(c.id ?? "")) erros.push(`${rotulo}: formato de id inválido`);
    if (!SUPERFICIES_OBRIGATORIAS.includes(c.superficie)) erros.push(`${rotulo}: superfície desconhecida: ${c.superficie}`);
    if (!TIPOS.has(c.tipo)) erros.push(`${rotulo}: tipo inválido: ${c.tipo}`);
    if (!STATUS_VALIDOS.has(c.status)) erros.push(`${rotulo}: status inválido: ${c.status}`);
    if (!Array.isArray(c.parecer) || c.parecer.length === 0) erros.push(`${rotulo}: parecer[] vazio`);
    if (!Array.isArray(c.rotas)) erros.push(`${rotulo}: rotas[] obrigatório (mesmo vazio)`);
    else {
      if (new Set(c.rotas).size !== c.rotas.length) erros.push(`${rotulo}: rotas[] com duplicata`);
      for (const r of c.rotas) if (typeof r !== "string" || !/^[A-Z]+ .+/.test(r)) erros.push(`${rotulo}: rota inválida em rotas[]: ${r}`);
    }
    if (c.tipo === "positivo" && c.efeito !== "controle_positivo") erros.push(`${rotulo}: positivo deve ter efeito=controle_positivo`);
    if (c.tipo === "readiness" && c.efeito !== "prontidao_t2") erros.push(`${rotulo}: readiness deve ter efeito=prontidao_t2`);
    if (c.tipo === "negativo" && (c.efeito === "controle_positivo" || c.efeito === "prontidao_t2")) erros.push(`${rotulo}: negativo não pode ter efeito de controle/readiness`);
    if (c.tipo === "readiness" && !/^T2-READY-\d+$/.test(c.id ?? "")) erros.push(`${rotulo}: readiness deve usar id T2-READY-NN`);
    if (c.status === "PASS" || c.status === "FAIL") {
      for (const campo of ["head_zona", "head_nexus", "head_base"]) if (!RE_HEAD.test(c[campo] ?? "")) erros.push(`${rotulo}: ${c.status} exige ${campo} (40 hex)`);
      if (!c.evidencia) erros.push(`${rotulo}: ${c.status} exige evidencia`);
      if (!RE_DATA.test(c.data_utc ?? "")) erros.push(`${rotulo}: ${c.status} exige data_utc ISO UTC`);
    }
    if (!porSuperficie.has(c.superficie)) porSuperficie.set(c.superficie, { neg: [], pos: [] });
    if (c.tipo === "negativo") porSuperficie.get(c.superficie).neg.push(c.id);
    if (c.tipo === "positivo") porSuperficie.get(c.superficie).pos.push(c.id);
  }
  if (!casos.some((c) => c.id === "T2-READY-01")) erros.push("T2-READY-01 ausente do catálogo");
  for (const s of SUPERFICIES_OBRIGATORIAS) {
    const g = porSuperficie.get(s);
    if (!g || g.neg.length === 0) erros.push(`superfície ${s}: sem caso adversarial negativo`);
    if (!g || g.pos.length === 0) erros.push(`superfície ${s}: sem controle positivo`);
  }
  return erros;
}

function percorrer(valor, visitar, chavePai = "") {
  if (Array.isArray(valor)) { for (const v of valor) percorrer(v, visitar, chavePai); return; }
  if (valor && typeof valor === "object") {
    for (const [k, v] of Object.entries(valor)) {
      visitar(k, v, chavePai);
      percorrer(v, visitar, k);
    }
  }
}

export function validarFixtures(fx) {
  const erros = [];
  const refs = (fx.companies ?? []).map((c) => c.ref);
  for (const r of ["A", "B", "SUSPENSA"]) if (!refs.includes(r)) erros.push(`fixtures: company ${r} ausente`);
  const creds = fx.credenciais_e_tokens ?? [];
  const tipos = new Set(creds.map((t) => t.tipo));
  for (const t of TIPOS_TOKEN) if (!tipos.has(t)) erros.push(`fixtures: tipo de token/credencial ausente: ${t}`);
  if (!tipos.has("platform_token")) erros.push("fixtures: platform_token (negativo) ausente");
  const tokenRefs = new Set(creds.map((t) => t.token_ref));
  for (const r of REFS_OBRIGATORIAS) if (!tokenRefs.has(r)) erros.push(`fixtures: token_ref obrigatória ausente: ${r}`);
  // SUSPENSA executável
  const porRef = new Map(creds.map((t) => [t.ref, t]));
  for (const r of ["usuario_suspenso", "api_key_suspensa", "sessao_console_suspensa", "driver_token_suspenso"]) {
    const t = porRef.get(r);
    if (!t) erros.push(`fixtures: credencial/ator suspenso obrigatório ausente: ${r}`);
    else if (t.company !== "SUSPENSA") erros.push(`fixtures: ${r} deve pertencer à company SUSPENSA`);
  }
  const dom = fx.fixtures_dominio ?? {};
  for (const d of DOMINIOS_FIXTURE) if (!dom[d] || dom[d].length === 0) erros.push(`fixtures: domínio ausente/vazio: ${d}`);
  for (const d of ["orders", "proofs_proof_files"]) {
    if (!(dom[d] ?? []).some((x) => x.company === "SUSPENSA")) erros.push(`fixtures: ${d} sem fixture da company SUSPENSA`);
  }
  if (!(fx.usuarios_console ?? []).some((u) => u.company === "SUSPENSA")) erros.push("fixtures: usuarios_console sem ator da company SUSPENSA");
  for (const t of creds) {
    if (!String(t.token_ref ?? "").startsWith("G2_")) erros.push(`fixtures: token_ref deve ser referência G2_* (nunca segredo literal): ${t.ref}`);
  }
  // nomes/arquivos e expiração
  const nomes = new Set((fx.arquivos_sinteticos ?? []).map((a) => a.nome));
  for (const n of ["polyglot-sintetico.bin", "grande-sintetico.bin"]) if (!nomes.has(n)) erros.push(`fixtures: arquivo sintético obrigatório ausente: ${n}`);
  for (const r of dom.reports_exports ?? []) if (!r.expira_em) erros.push(`fixtures: reports_exports sem expira_em (${r.id})`);
  const obrig = fx.manifesto_contagens?.obrigatorio_por_caso ?? [];
  for (const c of ["linhas_audit", "eventos_inbox_socket_notificacao", "sha256_arquivos_bucket"]) {
    if (!obrig.includes(c)) erros.push(`fixtures: manifesto_contagens.obrigatorio_por_caso sem ${c}`);
  }
  // coordenadas artificiais (não parecer cidade real)
  const conferirCoord = (lat, lng, onde) => {
    if (typeof lat !== "number" || typeof lng !== "number" || lat < -90 || lat > 90 || lng < -180 || lng > 180) { erros.push(`fixtures: coordenada inválida em ${onde}`); return; }
    const pareceBrasil = lat >= -35 && lat <= 6 && lng >= -75 && lng <= -30;
    if (pareceBrasil) erros.push(`fixtures: coordenada em ${onde} parece real (use valor artificial: 0/0 ou ±89.9/±179.9)`);
  };
  for (const p of dom.positions ?? []) conferirCoord(p.lat, p.lng, `positions:${p.id}`);
  for (const a of fx.arquivos_sinteticos ?? []) if (a.exif) conferirCoord(a.exif.gps_lat, a.exif.gps_lng, `exif:${a.nome}`);
  // segredo literal / campos proibidos / padrões amplos
  percorrer(fx, (k, v) => {
    if (/^(?:token|secret|password|senha|passwd|api_key)$/i.test(k)) erros.push(`fixtures: campo proibido (segredo literal?) ${k}`);
    if ((k === "token_ref" || k === "secret_ref") && typeof v === "string" && !v.startsWith("G2_")) erros.push(`fixtures: ${k} fora do padrão G2_*: ${v}`);
  });
  const texto = JSON.stringify(fx);
  const emails = texto.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) ?? [];
  for (const e of emails) {
    const dominio = e.split("@")[1].toLowerCase();
    if (!(dominio === "example.invalid" || dominio.endsWith(".invalid"))) erros.push(`fixtures: e-mail fora de .invalid/example.invalid: ${e}`);
  }
  const urls = texto.match(/https?:\/\/([^/"\s]+)/g) ?? [];
  for (const u of urls) {
    const host = u.replace(/^https?:\/\//, "").toLowerCase();
    if (!(host === "example.invalid" || host.endsWith(".invalid"))) erros.push(`fixtures: URL fora de .invalid: ${u}`);
  }
  const ips = texto.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g) ?? [];
  if (ips.length) erros.push(`fixtures: IP literal encontrado: ${ips[0]}`);
  const padroes = [
    [/flb_/i, "prefixo flb_"],
    [/Bearer\s+/i, "Bearer"],
    [/eyJ[A-Za-z0-9_-]{8,}/, "JWT eyJ..."],
    [/\b(?:sk|pk|rk)_(?:live|test|proj)?_?[A-Za-z0-9]{8,}/i, "chave sk_/pk_/rk_"],
    [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "chave privada PEM"],
    [/AKIA[0-9A-Z]{16}/, "AKIA"],
    [/ghp_[A-Za-z0-9]{20,}/, "ghp_"],
    [/\b[0-9a-f]{32,}\b/i, "hex longo"],
    [/\b[A-Za-z0-9+/]{64,}={0,2}\b/, "base64 longo"],
    [/"password"\s*:/i, "password em JSON"],
    [/"senha"\s*:/i, "senha em JSON"],
    [/\bpassword\b/i, "palavra password"],
  ];
  for (const [re, nome] of padroes) if (re.test(texto)) erros.push(`fixtures: contém valor proibido (${nome})`);
  return erros;
}

export function chavesDeCobertura(rotasDoc) {
  const chaves = new Map();
  for (const r of rotasDoc?.rotas ?? []) {
    if (!r?.metodo || !r?.padrao) continue;
    if (r.metodo === "ALL" || r.padrao.includes("*")) {
      for (const k of r.cobre ?? []) if (typeof k === "string") chaves.set(k, { superficie: r.superficie, origem: r.origem, pai: `${r.metodo} ${r.padrao}` });
    } else {
      chaves.set(`${r.metodo} ${r.padrao}`, { superficie: r.superficie, origem: r.origem });
    }
  }
  return chaves;
}

function metodoAceito(metodo, verbos) {
  if (verbos.includes("ALL") || verbos.includes(metodo)) return true;
  const sinonimos = {
    WS: ["CONNECT", "SUBSCRIBE", "EMIT", "SOCKET"],
    JOB: ["FILA", "QUEUE", "CLI", "WORKER"],
    SCHEDULE: ["SCHEDULER"],
  };
  return (sinonimos[metodo] ?? []).some((v) => verbos.includes(v));
}

export function validarMapa(casos, rotasDoc, mapaDoc) {
  const erros = [];
  const porId = new Map(casos.map((c) => [c.id, c]));
  const rotas = rotasDoc?.rotas ?? [];
  if (!Array.isArray(rotas) || rotas.length === 0) return ["manifesto de rotas vazio"];
  const chavesManifesto = new Set();
  const cobertura = new Map();
  for (const r of rotas) {
    if (!r.metodo || !r.padrao || !r.origem || !r.superficie) { erros.push(`rota inválida no manifesto (metodo/padrao/origem/superficie): ${JSON.stringify(r)}`); continue; }
    const chave = `${r.metodo} ${r.padrao}`;
    if (chavesManifesto.has(chave)) erros.push(`rota duplicada no manifesto: ${chave}`);
    chavesManifesto.add(chave);
    if (r.metodo === "ALL" || r.padrao.includes("*")) {
      if (!Array.isArray(r.cobre) || r.cobre.length === 0) { erros.push(`rota ${r.metodo === "ALL" ? "ALL" : "com curinga"} exige cobre[] explícito (rotas reais que cobre): ${chave}`); continue; }
      for (const k of r.cobre) {
        if (typeof k !== "string" || !/^[A-Z]+ \S+/.test(k)) { erros.push(`${chave}: entrada inválida em cobre[]: ${k}`); continue; }
        const mc = k.split(" ")[0];
        if (r.metodo !== "ALL" && mc !== r.metodo) erros.push(`${chave}: cobre[] com método diferente do curinga: ${k}`);
        if (cobertura.has(k)) erros.push(`cobertura duplicada de rota explícita: ${k}`);
        cobertura.set(k, { superficie: r.superficie, origem: r.origem, pai: chave });
      }
    } else {
      if (cobertura.has(chave)) erros.push(`cobertura duplicada de rota: ${chave}`);
      cobertura.set(chave, { superficie: r.superficie, origem: r.origem });
    }
  }
  const mapa = mapaDoc?.rotas ?? {};
  for (const chave of Object.keys(mapa)) if (!cobertura.has(chave)) erros.push(`mapa aponta rota inexistente no manifesto: ${chave}`);
  for (const [chave, info] of cobertura) {
    const ids = mapa[chave];
    if (!Array.isArray(ids) || ids.length === 0) { erros.push(`rota SEM caso adversarial (CI vermelho): ${chave}`); continue; }
    let temNegativo = false;
    const metodo = chave.split(" ")[0];
    for (const id of ids) {
      const c = porId.get(id);
      if (!c) { erros.push(`${chave}: caso inexistente no catálogo: ${id}`); continue; }
      if (!Array.isArray(c.rotas) || !c.rotas.includes(chave)) erros.push(`vínculo semântico rota×caso: ${chave} mapeada para ${id}, mas o caso não declara essa chave em rotas[]`);
      if (info.superficie && c.superficie !== info.superficie) erros.push(`vínculo semântico rota×caso: ${chave} (superfície ${info.superficie}) mapeada para ${id} (superfície ${c.superficie})`);
      const verbos = String(c.verbo ?? "").toUpperCase().split(/[\/,\s]+/).filter(Boolean);
      if (!metodoAceito(metodo, verbos)) erros.push(`vínculo semântico rota×caso: método ${metodo} de ${chave} incompatível com verbo '${c.verbo}' de ${id}`);
      if (c.tipo === "negativo") temNegativo = true;
    }
    if (!temNegativo) erros.push(`rota sem caso ADVERSARIAL NEGATIVO (só controle positivo/readiness não basta): ${chave}`);
    for (const c of casos) {
      if (c.superficie !== info.superficie) continue;
      if (!Array.isArray(c.rotas) || !c.rotas.includes(chave)) continue;
      if (!ids.includes(c.id)) erros.push(`vínculo semântico caso×rota: ${c.id} declara ${chave} (superfície ${info.superficie}) mas o mapa não lista o caso em ${chave}`);
    }
  }
  return erros;
}

const CAMPOS_GATE = ["head_zona", "head_nexus", "head_base"];

export function validarGate(casos, rotasDoc, mapaDoc) {
  const erros = [...validarCasos(casos), ...validarMapa(casos, rotasDoc, mapaDoc)];
  const tuplas = new Set();
  for (const c of casos) {
    const rotulo = c?.id ?? "<sem id>";
    if (c.status !== "PASS") erros.push(`gate: ${rotulo} com status ${c.status} (somente PASS; PENDENTE/NAO_MEDIDO/FAIL bloqueiam)`);
    let headsOk = true;
    for (const campo of CAMPOS_GATE) {
      if (!RE_HEAD.test(c[campo] ?? "")) { erros.push(`gate: ${rotulo} sem ${campo} 40 hex`); headsOk = false; }
    }
    if (headsOk) tuplas.add(CAMPOS_GATE.map((k) => c[k]).join(":"));
    if (!c.evidencia) erros.push(`gate: ${rotulo} sem evidencia`);
    if (!c.resultado) erros.push(`gate: ${rotulo} sem resultado`);
    if (!c.verificador) erros.push(`gate: ${rotulo} sem verificador`);
    if (!RE_DATA.test(c.data_utc ?? "")) erros.push(`gate: ${rotulo} sem data_utc ISO UTC`);
  }
  if (tuplas.size > 1) erros.push("gate: heads (zona/nexus/base) divergem entre casos");
  const t2 = casos.find((c) => c.id === "T2-READY-01");
  if (!t2) erros.push("gate: T2-READY-01 ausente");
  else if (t2.status !== "PASS") erros.push(`gate: T2-READY-01 com status ${t2.status} (exige PASS no mesmo head)`);
  return [...new Set(erros)];
}

function sha256Arquivo(caminho) {
  return createHash("sha256").update(readFileSync(caminho)).digest("hex");
}

export function verificarRodada(dir, casos) {
  const erros = [];
  const pRel = join(dir, "RELATORIO.md");
  const pRes = join(dir, "RESULTADOS.json");
  const pSha = join(dir, "SHA256SUMS");
  for (const [nome, p] of [["RELATORIO.md", pRel], ["RESULTADOS.json", pRes], ["SHA256SUMS", pSha]]) {
    if (!existsSync(p) || !statSync(p).isFile()) erros.push(`rodada: arquivo ausente ${nome}`);
  }
  let hashes = new Map();
  if (existsSync(pSha)) {
    const linhas = readFileSync(pSha, "utf8").split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith("#"));
    for (const l of linhas) {
      const m = l.match(/^([0-9a-f]{64})\s+\*?(.+)$/);
      if (!m) { erros.push(`rodada: linha inválida em SHA256SUMS: ${l.slice(0, 80)}`); continue; }
      let rel = m[2].trim().replace(/^\.\//, "");
      if (isAbsolute(rel) || rel.split(/[\\/]/).includes("..")) { erros.push(`rodada: caminho inseguro em SHA256SUMS: ${rel}`); continue; }
      const alvo = join(dir, rel);
      if (!existsSync(alvo) || !statSync(alvo).isFile()) { erros.push(`rodada: arquivo listado em SHA256SUMS não existe: ${rel}`); continue; }
      const real = sha256Arquivo(alvo);
      if (real !== m[1]) erros.push(`rodada: SHA-256 divergente para ${rel}`);
      hashes.set(rel, m[1]);
    }
    for (const nome of ["RELATORIO.md", "RESULTADOS.json"]) if (!hashes.has(nome)) erros.push(`rodada: SHA256SUMS não cobre ${nome}`);
  }
  if (existsSync(pRes)) {
    try {
      const j = JSON.parse(readFileSync(pRes, "utf8"));
      const arr = Array.isArray(j) ? j : j?.resultados;
      if (!Array.isArray(arr)) erros.push("rodada: RESULTADOS.json sem lista de resultados");
      else {
        const porId = new Map();
        for (const r of arr) {
          if (!r?.id) { erros.push("rodada: RESULTADOS.json com registro sem id"); continue; }
          if (porId.has(r.id)) erros.push(`rodada: RESULTADOS.json com id duplicado: ${r.id}`);
          porId.set(r.id, r);
        }
        for (const c of casos) {
          const r = porId.get(c.id);
          if (!r) { erros.push(`rodada: RESULTADOS.json sem registro para ${c.id}`); continue; }
          if (r.status !== "PASS") erros.push(`rodada: RESULTADOS.json ${c.id} com status ${r.status} (exige PASS)`);
          for (const campo of CAMPOS_GATE) if (r[campo] !== c[campo]) erros.push(`rodada: RESULTADOS.json ${c.id} com ${campo} diferente do catálogo`);
        }
      }
    } catch (e) { erros.push(`rodada: RESULTADOS.json inválido: ${e.message}`); }
  }
  if (existsSync(pRel)) {
    const rel = readFileSync(pRel, "utf8");
    const heads = new Map();
    for (const c of casos) for (const campo of CAMPOS_GATE) if (RE_HEAD.test(c[campo] ?? "")) heads.set(c[campo], campo);
    if (heads.size === 0) erros.push("rodada: RELATORIO.md sem heads 40 hex nos casos para conferir");
    for (const [head, campo] of heads) if (!rel.includes(head)) erros.push(`rodada: RELATORIO.md não cita ${campo}=${head}`);
  }
  return [...new Set(erros)];
}

function resumo(casos) {
  const linhas = [];
  let neg = 0, pos = 0, ready = 0;
  for (const s of SUPERFICIES_OBRIGATORIAS) {
    const doS = casos.filter((c) => c.superficie === s);
    const n = doS.filter((c) => c.tipo === "negativo").length;
    const p = doS.filter((c) => c.tipo === "positivo").length;
    const r = doS.filter((c) => c.tipo === "readiness").length;
    neg += n; pos += p; ready += r;
    linhas.push(`  ${s.padEnd(24)} negativos=${String(n).padStart(2)}  controles+ =${p}${r ? `  readiness=${r}` : ""}`);
  }
  const status = {};
  for (const c of casos) status[c.status] = (status[c.status] ?? 0) + 1;
  return { linhas, neg, pos, ready, total: casos.length, status };
}

function rodar() {
  const casos = JSON.parse(readFileSync(caminhoCasos, "utf8"));
  const fx = JSON.parse(readFileSync(caminhoFixtures, "utf8"));
  const rotas = JSON.parse(readFileSync(caminhoRotas, "utf8"));
  const mapa = JSON.parse(readFileSync(caminhoMapa, "utf8"));
  const erros = [...validarCasos(casos), ...validarFixtures(fx), ...validarMapa(casos, rotas, mapa)];
  let chaves = 0;
  try { chaves = chavesDeCobertura(rotas).size; } catch {}
  const r = resumo(casos);
  console.log(`catálogo: ${r.total} registros (${r.neg} negativos + ${r.pos} controles positivos + ${r.ready} readiness), status: ${JSON.stringify(r.status)}`);
  for (const l of r.linhas) console.log(l);
  console.log(`manifesto de rotas: ${rotas.rotas?.length ?? 0} entradas → ${chaves} chaves de cobertura (${rotas.nota ?? "sem nota"})`);
  if (caminhoRodada) {
    const er = verificarRodada(resolve(caminhoRodada), casos);
    if (er.length) { console.error("\nREPROVADO (rodada):"); for (const e of er) console.error(` - ${e}`); return 1; }
    console.log(`rodada conferida: ${resolve(caminhoRodada)}`);
  }
  if (erros.length) {
    console.error(`\nREPROVADO (${erros.length}):`);
    for (const e of erros) console.error(` - ${e}`);
    return 1;
  }
  console.log("\nOK estático: catálogo, fixtures e mapa rota→caso válidos. Isto NÃO é PASS de gate; o único modo aceito para veredito é --gate --rodada <dir> com 100% PASS no mesmo head.");
  return 0;
}

function rodarGate() {
  if (!caminhoRodada) {
    console.error("REPROVADO: modo --gate exige --rodada <pasta> com RELATORIO.md, RESULTADOS.json e SHA256SUMS.");
    return 1;
  }
  const casos = JSON.parse(readFileSync(caminhoCasos, "utf8"));
  const rotas = JSON.parse(readFileSync(caminhoRotas, "utf8"));
  const mapa = JSON.parse(readFileSync(caminhoMapa, "utf8"));
  const erros = [...validarGate(casos, rotas, mapa), ...verificarRodada(resolve(caminhoRodada), casos)];
  const unicos = [...new Set(erros)];
  if (unicos.length) {
    console.error(`GATE REPROVADO (${unicos.length}):`);
    for (const e of unicos) console.error(` - ${e}`);
    return 1;
  }
  const h = CAMPOS_GATE.map((k) => `${k}=${casos[0][k]}`).join(" ");
  console.log(`GATE OK nos critérios objetivos: ${casos.length}/${casos.length} PASS, rota→caso 100% coberto, rodada íntegra (${h}). Parecer PASS G2 ainda exige assinatura de QA + Segurança.`);
  return 0;
}

function selfTest() {
  const casos = JSON.parse(readFileSync(caminhoCasos, "utf8"));
  const fx = JSON.parse(readFileSync(caminhoFixtures, "utf8"));
  const rotas = JSON.parse(readFileSync(caminhoRotas, "utf8"));
  const mapa = JSON.parse(readFileSync(caminhoMapa, "utf8"));
  const falhas = [];
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const esperaErro = (erros, msg, nome) => { if (!erros || erros.length === 0) falhas.push(`não reprovou: ${nome}`); else if (msg && !erros.some((e) => String(e).includes(msg))) falhas.push(`${nome}: erro sem '${msg}' (veio: ${erros[0]})`); };
  let mutacoes = 0;
  const testar = (nome, msg, fn) => { mutacoes++; try { esperaErro(fn(), msg, nome); } catch (e) { falhas.push(`${nome}: exceção ${e.message}`); } };

  // 1) rota nova sem caso
  testar("rota nova sem caso", "rota SEM caso", () => {
    const r = clone(rotas); r.rotas.push({ metodo: "POST", padrao: "/v1/rota-nova-sem-teste", origem: "zona", superficie: "api_v1_int_v1" });
    return validarMapa(casos, r, mapa);
  });
  // 2) rota mapeada só para controle positivo (com rotas declarada para isolar a regra)
  testar("rota só com controle positivo", "sem caso ADVERSARIAL NEGATIVO", () => {
    const cs = clone(casos); const key = "GET /api/v1/expedicao/orders";
    const pos = cs.find((c) => c.id === "ADV-API-P01"); pos.rotas.push(key);
    const m = clone(mapa); m.rotas[key] = ["ADV-API-P01"];
    return validarMapa(cs, rotas, m);
  });
  // 3) superfície sem negativo
  testar("superfície sem caso negativo", "sem caso adversarial negativo", () => {
    const cs = clone(casos).map((c) => c.superficie === "webhooks" && c.tipo === "negativo" ? { ...c, tipo: "positivo", efeito: "controle_positivo" } : c);
    return validarCasos(cs);
  });
  // 4) PASS sem head/evidência (estático)
  testar("PASS sem head/evidência", "exige head_zona", () => { const cs = clone(casos); cs[0].status = "PASS"; return validarCasos(cs); });
  // 5) fixture com token literal
  testar("token_ref literal", "referência G2_", () => { const f = clone(fx); f.credenciais_e_tokens[0].token_ref = "valor-literal"; return validarFixtures(f); });
  // 6) vínculo semântico: método incompatível
  testar("método incompatível rota×caso", "método DELETE", () => {
    const key = "DELETE /api/v1/expedicao/orders/:id";
    const cs = clone(casos); cs.find((c) => c.id === "ADV-API-17").rotas.push(key);
    const m = clone(mapa); m.rotas[key] = ["ADV-API-17"];
    return validarMapa(cs, rotas, m);
  });
  // 7) vínculo semântico: superfície incompatível
  testar("superfície incompatível rota×caso", "superfície", () => {
    const key = "GET /api/v1/expedicao/orders/:id";
    const cs = clone(casos); const c = cs.find((x) => x.id === "ADV-CFG-01"); c.rotas.push(key); c.verbo = "GET";
    const m = clone(mapa); m.rotas[key] = ["ADV-API-01", "ADV-API-16", "ADV-API-17", "ADV-CFG-01"];
    return validarMapa(cs, rotas, m);
  });
  // 8) fixture sem domínio obrigatório
  testar("fixture sem domínio", "domínio ausente", () => { const f = clone(fx); delete f.fixtures_dominio.notifications; return validarFixtures(f); });
  // 9) mapa aponta rota inexistente
  testar("mapa aponta rota inexistente", "rota inexistente", () => { const m = clone(mapa); m.rotas["GET /rota-que-nao-existe"] = ["ADV-API-01"]; return validarMapa(casos, rotas, m); });
  // 9b) reciprocidade caso→mapa: caso declara a rota real, mas o mapa não o lista
  testar("caso declara rota real fora do mapa", "mapa não lista o caso", () => {
    const key = "GET /api/v1/expedicao-bff/orders/:id";
    const m = clone(mapa); m.rotas[key] = m.rotas[key].filter((id) => id !== "ADV-API-21");
    return validarMapa(casos, rotas, m);
  });

  // base de gate tudo PASS no mesmo head
  const gateBase = clone(casos);
  for (const c of gateBase) {
    c.status = "PASS"; c.head_zona = "a".repeat(40); c.head_nexus = "b".repeat(40); c.head_base = "c".repeat(40);
    c.evidencia = "log sintético da rodada"; c.data_utc = "2026-12-26T22:00:00Z"; c.resultado = "ok"; c.verificador = "QA+Segurança";
  }
  const gateErros = validarGate(gateBase, rotas, mapa);
  if (gateErros.length) falhas.push("base de gate válida foi reprovada: " + gateErros[0]);
  // 10) gate com NAO_MEDIDO
  testar("gate com NAO_MEDIDO", "somente PASS", () => { const cs = clone(gateBase); cs[0].status = "NAO_MEDIDO"; return validarGate(cs, rotas, mapa); });
  // 11) gate com evidência ausente
  testar("gate sem evidência", "sem evidencia", () => { const cs = clone(gateBase); cs[1].evidencia = ""; return validarGate(cs, rotas, mapa); });
  // 12) gate com head divergente
  testar("gate com head divergente", "divergem", () => { const cs = clone(gateBase); cs[2].head_nexus = "d".repeat(40); return validarGate(cs, rotas, mapa); });

  // 13/14) rodada: SHA inválido e relatório sem head
  const dir = mkdtempSync(join(tmpdir(), "g2-rodada-selftest-"));
  try {
    const resultados = gateBase.map((c) => ({ id: c.id, status: c.status, head_zona: c.head_zona, head_nexus: c.head_nexus, head_base: c.head_base }));
    writeFileSync(join(dir, "RESULTADOS.json"), JSON.stringify({ resultados }, null, 2));
    const relBom = `# Relatório sintético\nhead_zona=${"a".repeat(40)} head_nexus=${"b".repeat(40)} head_base=${"c".repeat(40)}\n`;
    writeFileSync(join(dir, "RELATORIO.md"), relBom);
    const shaDe = (nome) => createHash("sha256").update(readFileSync(join(dir, nome))).digest("hex");
    const escreverSha = () => writeFileSync(join(dir, "SHA256SUMS"), `${shaDe("RELATORIO.md")}  RELATORIO.md\n${shaDe("RESULTADOS.json")}  RESULTADOS.json\n`);
    escreverSha();
    const base = verificarRodada(dir, gateBase);
    if (base.length) falhas.push("rodada base válida foi reprovada: " + base[0]);
    // 13) sha inválido
    testar("rodada com SHA256SUMS inválido", "SHA-256 divergente", () => { writeFileSync(join(dir, "RELATORIO.md"), relBom + "\n adulterado"); return verificarRodada(dir, gateBase); });
    // 14) relatório sem head_nexus (com SHA coerente)
    testar("rodada sem head no relatório", "não cita head_nexus", () => {
      writeFileSync(join(dir, "RELATORIO.md"), `# Relatório sintético\nhead_zona=${"a".repeat(40)} head_base=${"c".repeat(40)}\n`); escreverSha(); return verificarRodada(dir, gateBase);
    });
  } finally { rmSync(dir, { recursive: true, force: true }); }

  if (falhas.length) { console.error("SELF-TEST FALHOU:", falhas); return 1; }
  console.log(`SELF-TEST OK: ${mutacoes} mutações reprovadas (rota nova sem caso, rota só positiva, superfície sem negativo, PASS sem head/evidência, token literal, método incompatível, superfície incompatível, fixture sem domínio, rota inexistente no mapa, caso declara rota real fora do mapa, NAO_MEDIDO no gate, evidência ausente no gate, head divergente no gate, SHA256SUMS inválido na rodada, relatório sem head_nexus).`);
  return 0;
}

const souModulo = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (souModulo) {
  if (flag("--self-test")) process.exit(selfTest());
  if (flag("--gate")) process.exit(rodarGate());
  process.exit(rodar());
}
