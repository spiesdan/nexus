#!/usr/bin/env node
// Validador v2.0 do catálogo adversarial G2 (C-07) — QA Expedição P1.
// v1.16 REABERTA (decisão do dono 144/144, 27/12/2026): NÃO existe escopo reduzido,
// NÃO existe `fora_de_escopo` e ADV-AUTH-11 NÃO é NAO_MEDIDO admissível.
// O `--gate` só aceita o contrato COMPLETO: 144/144 PASS medidos no mesmo head exato
// (zona/nexus/base), T2-READY-01 PASS, 0 FAIL, 0 PENDENTE, 0 NAO_MEDIDO, provas/evidência/
// saída/delta_B em todos os 144. 143/144 PASS, AUTH-11 NAO_MEDIDO, PENDENTE ou FAIL reprovam.
// Rótulo de sucesso: "G2 contrato completo (144/144) — 144/144 PASS, 0 FAIL, 0 NAO_MEDIDO, 0 PENDENTE".
// O conjunto dos 144 ids `implementado` é pinado por SHA-256 (ESCOPO_D26_SHA256).
// Uso:
//   node validar_suite_g2.mjs                     # validação estática (NÃO é PASS; --gate é o único modo de veredito)
//   node validar_suite_g2.mjs --gate --rodada <dir> --casos <rodada>/casos-atualizados-g2.json --rotas <rotas-real.json> --mapa <mapa-real.json> --selo-b3 <selo>
//   node validar_suite_g2.mjs --self-test
// Opções: --rotas --mapa --casos --fixtures --rodada --gate --self-test
// Sem dependências externas. Não imprime segredos (fixtures só têm refs G2_*).
import { readFileSync, writeFileSync, existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join, resolve, isAbsolute } from "node:path";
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

// ---------------------------------------------------------------------------
// v1.16 (reaberta pela decisão do dono 144/144, 27/12/2026): o G2 só fecha com o
// contrato completo 144/144 medido no head exato. NÃO existe escopo reduzido, NÃO existe
// `fora_de_escopo` e ADV-AUTH-11 NÃO é NAO_MEDIDO admissível: precisa ser medido (PASS).
// `--gate` exige os 144 casos PASS no mesmo head, T2-READY-01 PASS, 0 FAIL, 0 PENDENTE,
// 0 NAO_MEDIDO, mesmo head (zona/nexus/base), provas/evidência/saída/delta_B em todos.
// Rótulo de sucesso: "G2 contrato completo (144/144) — 144/144 PASS, 0 FAIL, 0 NAO_MEDIDO, 0 PENDENTE".
// ---------------------------------------------------------------------------
export const CRITERIO_V116 = "d16_contrato_completo_144_144_v1.16";
export const CRITERIO_D26 = CRITERIO_V116; // alias de compatibilidade
export const ESCOPO_IMPLEMENTADO = "implementado";
export const ESCOPO_FORA = "fora_de_escopo"; // legado: PROIBIDO na v1.16 (144/144 em escopo)
export const ESCOPO_IMPLEMENTADO_TOTAL = 144;
export const ESCOPO_FORA_TOTAL = 0;
export const AUTH11_ID = "ADV-AUTH-11";
export const FORA_DE_ESCOPO_MOTIVO = "fora_de_escopo_d26"; // legado: proibido na v1.16
// sha256 de JSON.stringify(sorted(ids dos 144 implementado)) — v1.16 reaberta 144/144.
export const ESCOPO_D26_SHA256 = "c32f634bcee12c142df1eb20a7afe9efa9d98aa5f9fdd24d8d4cdd4c3db15feb";
export const ROTULO_COMPLETO = "G2 contrato completo (144/144) — 144/144 PASS, 0 FAIL, 0 NAO_MEDIDO, 0 PENDENTE";
export const ROTULO_HONESTO_D26 = ROTULO_COMPLETO; // alias de compatibilidade
// F-03/F-04 (correções obrigatórias Segurança, v1.13): pinos de integridade do gate.
// Cabeças-alvo da candidata v1.16 (diagnóstico): zona v0.1.5 (eef09b8a), Nexus main c16e2486 (#1394/#1395), base 3a9da342.
// Serão atualizados para o novo head (com as rotas/contrato 144) na selagem final: QA+Segurança.
export const HEAD_ZONA_D26 = "eef09b8ad053380219dab2e0714c43a39fa72531";
export const HEAD_NEXUS_D26 = "c16e2486647f99a468923c45cb67985cccec8325";
export const HEAD_BASE_D26 = "3a9da34296870f84c841f49e824e22b8817cc629";
export const HEADS_CONGELADOS_D26 = { head_zona: HEAD_ZONA_D26, head_nexus: HEAD_NEXUS_D26, head_base: HEAD_BASE_D26 };
export const CATALOGO_G2_SHA256_D26 = "ce6690433efc0197581474477661e2a8cbcb6f45e8dc8df4868e0e5a11cc2f30";
export const FIXTURES_G2_SHA256_D26 = "dc9d168e3bd7a9fc3fb670a9b87c85c957b18bd2f23fdd777093a357ee3b24f8"; // fixtures v1.7 (v1.6 + refs G2_ADMIN_CONSOLE_SESSION e G2_REVOKED_TOKEN)
// Manifesto/mapa reais do head congelado 0b6b91d8 (diagnóstico): o novo manifesto 144 será
// regenerado no novo head e pinado aqui na selagem final (QA+Segurança).
export const ROTAS_REAL_SHA256_D26 = "f3ffc5aff5222ceb7f5b0148cad6b7abde9797dd1429c6b85d3e0098a857a838";
export const MAPA_REAL_SHA256_D26 = "27bceb7d3a7d797c4dab53a417ae6d986f75568bd96e92a03d63a5fe8f487ca6";
// v1.16: selo b3 RE-PINADO em staging-g2/ (zona v0.1.5 eef09b8 + Nexus c16e2486 + base 3a9da342;
// SHA256SUMS 6066fac8…, 18/18 OK 2×) — aceito na candidata; b3 antigo (1654faae…) fica só no histórico.
export const SELO_B3_ANTIGO_SHA256SUMS = "1654faaef8baef5f92ea2cbb9770e31b6f93120dfcd91bf5a53b3f65bbc2a854";
export const SELO_B3_SHA256SUMS = "6066fac8e9ee256222242330d659065d0f5b38187124b358588efec2b13308fc";
export const SELO_B3P_SHA256SUMS = "769c528fb1fa0984229d306ebf8645a863c2ad0e0a213d5f105214a0661938f5";
export const SELO_B5_SHA256SUMS = "97f8f17a76708fcd00f6a0b424f1217165a1d6f12656dd25ed2a14a44861a2bf"; // selo b5 (staging limpo Nexus c16e2486 + zona v0.1.6/7fde0cbe; 19/19 OK)
export const SELOS_ACEITOS_D26 = [SELO_B5_SHA256SUMS, SELO_B3_SHA256SUMS, SELO_B3P_SHA256SUMS];

export function hashEscopo(casos) {
  const impl = (casos ?? [])
    .filter((c) => c?.escopo_v1_11 === ESCOPO_IMPLEMENTADO)
    .map((c) => c.id)
    .sort();
  return createHash("sha256").update(JSON.stringify(impl), "utf8").digest("hex");
}

/** v1.16 reaberta: os 144 registros são obrigatoriamente `implementado` e o conjunto é selado por hash. */
export function validarEscopo(casos) {
  const erros = [];
  if (!Array.isArray(casos)) return ["escopo: catálogo não é array"];
  let impl = 0;
  let fora = 0;
  for (const c of casos) {
    const rotulo = c?.id ?? "<sem id>";
    if (c?.escopo_v1_11 === ESCOPO_IMPLEMENTADO) impl += 1;
    else if (c?.escopo_v1_11 === ESCOPO_FORA) {
      fora += 1;
      erros.push(`escopo v1.16: ${rotulo} com escopo_v1_11 fora_de_escopo — proibido (144/144 em escopo; decisão do dono revogou o corte)`);
    } else erros.push(`escopo v1.16: ${rotulo} com escopo_v1_11 inválido/ausente`);
  }
  if (impl !== ESCOPO_IMPLEMENTADO_TOTAL) erros.push(`escopo v1.16: ${impl} implementado (esperado ${ESCOPO_IMPLEMENTADO_TOTAL}/144)`);
  if (fora !== ESCOPO_FORA_TOTAL) erros.push(`escopo v1.16: ${fora} fora_de_escopo (esperado 0; nenhum caso pode ficar fora)`);
  if (casos.length !== ESCOPO_IMPLEMENTADO_TOTAL) {
    erros.push(`escopo v1.16: catálogo com ${casos.length} registros (esperado ${ESCOPO_IMPLEMENTADO_TOTAL})`);
  }
  if (impl === ESCOPO_IMPLEMENTADO_TOTAL && hashEscopo(casos) !== ESCOPO_D26_SHA256) {
    erros.push("escopo v1.16: conjunto dos 144 implementado (144/144) difere do selado (hash diverge)");
  }
  return erros;
}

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

/**
 * `--gate` v1.16 reaberta (decisão do dono 144/144): exige 144/144 PASS medidos.
 * - os 144 registros são `implementado` (validarEscopo); nenhum fora de escopo;
 * - todos PASS, mesmo head (zona/nexus/base) e igual ao head-alvo pinado;
 * - T2-READY-01 PASS; AUTH-11 precisa ser medido (PASS) — NAO_MEDIDO nunca é admitido;
 * - evidência/resultado/verificador/saída/provas não vazias/delta_B medido e zero/sem ressalva.
 * 143/144 PASS, AUTH-11 NAO_MEDIDO, PENDENTE ou FAIL reprovam.
 */
export function validarGate144(casos, rotasDoc, mapaDoc) {
  const erros = [...validarCasos(casos), ...validarMapa(casos, rotasDoc, mapaDoc), ...validarEscopo(casos)];
  const tuplas = new Set();
  let pass = 0;
  for (const c of casos) {
    const rotulo = c?.id ?? "<sem id>";
    if (c.escopo_v1_11 !== ESCOPO_IMPLEMENTADO) continue;
    if (c.status !== "PASS") {
      const extra = c.id === AUTH11_ID ? "; ADV-AUTH-11 precisa ser medido" : "";
      erros.push(`gate 144/144: ${rotulo} com status ${c.status} (somente PASS; NAO_MEDIDO/PENDENTE/FAIL bloqueiam${extra})`);
      continue;
    }
    let headsOk = true;
    for (const campo of CAMPOS_GATE) {
      if (!RE_HEAD.test(c[campo] ?? "")) {
        erros.push(`gate 144/144: ${rotulo} sem ${campo} 40 hex`);
        headsOk = false;
        continue;
      }
      if (c[campo] !== HEADS_CONGELADOS_D26[campo]) {
        erros.push(`gate 144/144: ${rotulo} com ${campo} divergente do head congelado v1.16 (esperado ${HEADS_CONGELADOS_D26[campo]}, obtido ${c[campo]})`);
        headsOk = false;
      }
    }
    if (headsOk) tuplas.add(CAMPOS_GATE.map((k) => c[k]).join(":"));
    if (!c.evidencia) erros.push(`gate 144/144: ${rotulo} sem evidencia`);
    if (!c.resultado) erros.push(`gate 144/144: ${rotulo} sem resultado`);
    if (typeof c.verificador !== "string" || c.verificador.trim().length === 0) erros.push(`gate 144/144: ${rotulo} sem verificador`);
    if (typeof c.saida !== "string" || c.saida.trim().length === 0) erros.push(`gate 144/144: ${rotulo} sem saida`);
    if (!Array.isArray(c.provas) || c.provas.length === 0) erros.push(`gate 144/144: ${rotulo} sem provas (PASS exige provas não vazias)`);
    if (!c.delta_B || c.delta_B.medido !== true || c.delta_B.zero !== true) erros.push(`gate 144/144: ${rotulo} sem delta_B medido=true e zero=true`);
    if (c.ressalva) erros.push(`gate 144/144: ${rotulo} PASS com ressalva`);
    if (!RE_DATA.test(c.data_utc ?? "")) erros.push(`gate 144/144: ${rotulo} sem data_utc ISO UTC`);
    pass += 1;
  }
  if (tuplas.size > 1) erros.push("gate 144/144: heads (zona/nexus/base) divergem entre os casos PASS");
  if (pass !== 144) erros.push(`gate 144/144: ${pass}/144 PASS (exige 144/144 medidos no mesmo head)`);
  const t2 = casos.find((c) => c.id === "T2-READY-01");
  if (!t2) erros.push("gate 144/144: T2-READY-01 ausente");
  else if (t2.status !== "PASS") erros.push(`gate 144/144: T2-READY-01 com status ${t2.status} (exige PASS no mesmo head)`);
  return [...new Set(erros)];
}

function sha256Arquivo(caminho) {
  return createHash("sha256").update(readFileSync(caminho)).digest("hex");
}

export function validarSeloB3(caminho, esperados = SELOS_ACEITOS_D26) {
  if (!caminho || !existsSync(caminho) || !statSync(caminho).isFile()) return ["selo b5/b3/b3' ausente: informe --selo-b3 <staging-g2/SHA256SUMS>"];
  const real = sha256Arquivo(caminho);
  if (!esperados.includes(real)) {
    return [`selo b5/b3/b3' divergente: obtido ${real} não está nos selos aceitos v1.16 (${esperados.map((x) => String(x).slice(0, 12)).join(", ")})`];
  }
  return [];
}

export function verificarRodada144(dir, casos, opts = {}) {
  const erros = [];
  const pRel = join(dir, "RELATORIO.md");
  const pRes = join(dir, "RESULTADOS.json");
  const pSha = join(dir, "SHA256SUMS");
  const pCasos = join(dir, "casos-atualizados-g2.json");
  for (const [nome, p] of [["RELATORIO.md", pRel], ["RESULTADOS.json", pRes], ["SHA256SUMS", pSha], ["casos-atualizados-g2.json", pCasos]]) {
    if (!existsSync(p) || !statSync(p).isFile()) erros.push(`rodada: arquivo ausente ${nome}`);
  }
  const hashes = new Map();
  if (existsSync(pSha)) {
    const linhas = readFileSync(pSha, "utf8").split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith("#"));
    for (const l of linhas) {
      const m = l.match(/^([0-9a-f]{64})\s+\*?(.+)$/);
      if (!m) { erros.push(`rodada: linha inválida em SHA256SUMS: ${l.slice(0, 80)}`); continue; }
      const rel = m[2].trim().replace(/^\.\//, "");
      if (isAbsolute(rel) || rel.split(/[\\/]/).includes("..")) { erros.push(`rodada: caminho inseguro em SHA256SUMS: ${rel}`); continue; }
      const alvo = join(dir, rel);
      if (!existsSync(alvo) || !statSync(alvo).isFile()) { erros.push(`rodada: arquivo listado em SHA256SUMS não existe: ${rel}`); continue; }
      const real = sha256Arquivo(alvo);
      if (real !== m[1]) erros.push(`rodada: SHA-256 divergente para ${rel}`);
      hashes.set(rel, m[1]);
    }
    for (const nome of ["RELATORIO.md", "RESULTADOS.json", "casos-atualizados-g2.json"]) {
      if (!hashes.has(nome)) erros.push(`rodada: SHA256SUMS não cobre ${nome}`);
    }
  }
  if (existsSync(pCasos)) {
    const realCasos = sha256Arquivo(pCasos);
    if (hashes.has("casos-atualizados-g2.json") && hashes.get("casos-atualizados-g2.json") !== realCasos) {
      erros.push("rodada: SHA256SUMS diverge do conteúdo de casos-atualizados-g2.json");
    }
    if (typeof opts.casosSha256 === "string" && opts.casosSha256 !== realCasos) {
      erros.push(`rodada: --casos diverge do casos-atualizados-g2.json da rodada (--casos ${opts.casosSha256.slice(0, 12)}… ≠ rodada ${realCasos.slice(0, 12)}…)`);
    }
    try {
      const doc = JSON.parse(readFileSync(pCasos, "utf8"));
      if (JSON.stringify(doc) !== JSON.stringify(casos)) erros.push("rodada: conteúdo de casos-atualizados-g2.json difere do --casos");
    } catch { erros.push("rodada: casos-atualizados-g2.json inválido"); }
  }
  if (opts.rotasSha256 && opts.rotasSha256 !== ROTAS_REAL_SHA256_D26) {
    erros.push(`rodada: --rotas diverge do rotas-real congelado (esperado ${ROTAS_REAL_SHA256_D26.slice(0, 12)}…)`);
  }
  if (existsSync(pRes)) {
    try {
      const j = JSON.parse(readFileSync(pRes, "utf8"));
      if (j?.criterio !== CRITERIO_V116) erros.push(`rodada: RESULTADOS.json sem criterio ${CRITERIO_V116}`);
      if (j?.contrato_completo !== "ATINGIDO") erros.push("rodada: RESULTADOS.json precisa declarar contrato_completo=ATINGIDO (144/144)");
      if (j?.rotulo_honesto !== ROTULO_COMPLETO) erros.push(`rodada: RESULTADOS.json com rotulo_honesto diferente do rótulo completo (${ROTULO_COMPLETO})`);
      if (j?.d28?.auth11_nao_medido_registrado === true || j?.d144?.auth11_nao_medido_registrado === true) {
        erros.push("rodada: RESULTADOS.json ainda declara auth11_nao_medido_registrado (AUTH-11 precisa ser medido)");
      }
      if (j?.catalogo_sha256 !== CATALOGO_G2_SHA256_D26) erros.push(`rodada: catalogo_sha256 divergente do catálogo selado v1.16 (esperado ${CATALOGO_G2_SHA256_D26.slice(0, 12)}…)`);
      if (j?.fixtures_sha256 !== FIXTURES_G2_SHA256_D26) erros.push(`rodada: fixtures_sha256 divergente da v1.7 selada (esperado ${FIXTURES_G2_SHA256_D26.slice(0, 12)}…)`);
      if (j?.rotas_sha256 !== ROTAS_REAL_SHA256_D26) erros.push(`rodada: rotas_sha256 divergente do rotas-real congelado (esperado ${ROTAS_REAL_SHA256_D26.slice(0, 12)}…)`);
      const res = j?.resumo;
      if (!res || res.total !== 144 || res.PASS !== 144 || res.FAIL !== 0 || res.PENDENTE !== 0 || res.NAO_MEDIDO !== 0) {
        erros.push("rodada: resumo não corresponde ao critério v1.16 (total=144, PASS=144, FAIL=0, NAO_MEDIDO=0, PENDENTE=0)");
      }
      const ie = res?.escopo?.implementado;
      if (ie && (ie.total !== 144 || ie.PASS !== 144 || ie.FAIL !== 0 || ie.NAO_MEDIDO !== 0 || ie.PENDENTE !== 0)) {
        erros.push("rodada: resumo.escopo.implementado não é 144/144 PASS, 0 FAIL, 0 NAO_MEDIDO, 0 PENDENTE");
      }
      const fe = res?.escopo?.fora_de_escopo;
      if (fe && (fe.total !== 0 || fe.NAO_MEDIDO !== 0 || fe.marcados_fora_de_escopo !== 0)) {
        erros.push("rodada: resumo.escopo.fora_de_escopo deve ser 0 na v1.16 (144/144 em escopo)");
      }
      const arr = j?.resultados;
      if (!Array.isArray(arr)) erros.push("rodada: RESULTADOS.json sem lista de resultados");
      else {
        const porId = new Map();
        for (const r of arr) {
          if (!r?.id) { erros.push("rodada: RESULTADOS.json com registro sem id"); continue; }
          if (porId.has(r.id)) erros.push(`rodada: RESULTADOS.json com id duplicado: ${r.id}`);
          porId.set(r.id, r);
        }
        if (arr.length !== casos.length) erros.push(`rodada: RESULTADOS.json com ${arr.length} registros (esperado ${casos.length})`);
        for (const c of casos) {
          const r = porId.get(c.id);
          if (!r) { erros.push(`rodada: RESULTADOS.json sem registro para ${c.id}`); continue; }
          if (r.escopo !== c.escopo_v1_11) erros.push(`rodada: RESULTADOS.json ${c.id} com escopo ${r.escopo} diferente do catálogo (${c.escopo_v1_11})`);
          if (r.status !== "PASS") { erros.push(`rodada: RESULTADOS.json ${c.id} com status ${r.status} (exige PASS; 143/144 ou AUTH-11 NAO_MEDIDO reprovam)`); continue; }
          for (const campo of CAMPOS_GATE) {
            if (r[campo] !== c[campo]) erros.push(`rodada: RESULTADOS.json ${c.id} com ${campo} diferente do catálogo`);
            if (r[campo] !== HEADS_CONGELADOS_D26[campo]) erros.push(`rodada: RESULTADOS.json ${c.id} com ${campo} fora do head congelado v1.16`);
          }
          if (!r.evidencia) erros.push(`rodada: RESULTADOS.json ${c.id} sem evidencia`);
          if (!r.resultado) erros.push(`rodada: RESULTADOS.json ${c.id} sem resultado`);
          if (typeof r.verificador !== "string" || r.verificador.trim().length === 0) erros.push(`rodada: RESULTADOS.json ${c.id} sem verificador`);
          if (typeof r.saida !== "string" || r.saida.trim().length === 0) erros.push(`rodada: RESULTADOS.json ${c.id} sem saida`);
          if (!Array.isArray(r.provas) || r.provas.length === 0) erros.push(`rodada: RESULTADOS.json ${c.id} sem provas (PASS exige provas não vazias)`);
          if (!r.delta_B || r.delta_B.medido !== true || r.delta_B.zero !== true) erros.push(`rodada: RESULTADOS.json ${c.id} sem delta_B medido=true e zero=true`);
          if (r.ressalva) erros.push(`rodada: RESULTADOS.json ${c.id} PASS com ressalva`);
          if (!RE_DATA.test(r.data_utc ?? "")) erros.push(`rodada: RESULTADOS.json ${c.id} sem data_utc ISO UTC`);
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
    if (!rel.includes(ROTULO_COMPLETO)) erros.push(`rodada: RELATORIO.md sem rótulo completo obrigatório (${ROTULO_COMPLETO})`);
    if (/59\/59|60\/60|56\/56|84\/144|87\/144/.test(rel)) erros.push("rodada: RELATORIO.md contém rótulo antigo/reduzido revogado pela decisão 144/144");
  }
  return [...new Set(erros)];
}

function resumoEstatico(casos) {
  const linhas = [];
  let neg = 0, pos = 0, ready = 0, impl = 0, fora = 0;
  for (const s of SUPERFICIES_OBRIGATORIAS) {
    const doS = casos.filter((c) => c.superficie === s);
    const n = doS.filter((c) => c.tipo === "negativo").length;
    const p = doS.filter((c) => c.tipo === "positivo").length;
    const r = doS.filter((c) => c.tipo === "readiness").length;
    neg += n; pos += p; ready += r;
    linhas.push(`  ${s.padEnd(24)} negativos=${String(n).padStart(2)}  controles+ =${p}${r ? `  readiness=${r}` : ""}  (implementado=${doS.filter((c) => c.escopo_v1_11 === ESCOPO_IMPLEMENTADO).length})`);
  }
  for (const c of casos) {
    if (c.escopo_v1_11 === ESCOPO_IMPLEMENTADO) impl += 1;
    if (c.escopo_v1_11 === ESCOPO_FORA) fora += 1;
  }
  const status = {};
  for (const c of casos) status[c.status] = (status[c.status] ?? 0) + 1;
  return { linhas, neg, pos, ready, total: casos.length, impl, fora, status };
}

function rodar() {
  const casos = JSON.parse(readFileSync(caminhoCasos, "utf8"));
  const fx = JSON.parse(readFileSync(caminhoFixtures, "utf8"));
  const rotas = JSON.parse(readFileSync(caminhoRotas, "utf8"));
  const mapa = JSON.parse(readFileSync(caminhoMapa, "utf8"));
  const erros = [...validarCasos(casos), ...validarEscopo(casos), ...validarFixtures(fx), ...validarMapa(casos, rotas, mapa)];
  let chaves = 0;
  try { chaves = chavesDeCobertura(rotas).size; } catch {}
  const r = resumoEstatico(casos);
  console.log(`catálogo: ${r.total} registros (${r.neg} negativos + ${r.pos} controles positivos + ${r.ready} readiness); escopo v1.16: ${r.impl}/144 implementado + ${r.fora} fora de escopo (proibido); status: ${JSON.stringify(r.status)}`);
  for (const l of r.linhas) console.log(l);
  console.log(`manifesto de rotas: ${rotas.rotas?.length ?? 0} entradas → ${chaves} chaves de cobertura (${rotas.nota ?? "sem nota"})`);
  if (erros.length) {
    console.error(`\nREPROVADO (${erros.length}):`);
    for (const e of erros) console.error(` - ${e}`);
    return 1;
  }
  console.log(`\nOK estático: catálogo 144/144 em escopo (${ESCOPO_D26_SHA256.slice(0, 8)}…), fixtures e mapa rota→caso válidos. Isto NÃO é PASS de gate; o único modo aceito para veredito é --gate --rodada <dir> --casos <rodada>/casos-atualizados-g2.json --rotas <rotas-real.json> --mapa <mapa-real.json> --selo-b3 <selo>.`);
  return 0;
}

function rodarGate() {
  if (!caminhoRodada) {
    console.error("REPROVADO: modo --gate exige --rodada <pasta> com RELATORIO.md, RESULTADOS.json, casos-atualizados-g2.json e SHA256SUMS.");
    return 1;
  }
  const caminhoSelo = arg("--selo-b5", arg("--selo-b3", null));
  const pre = [];
  if (!caminhoSelo) pre.push("gate: --selo-b3 <staging-g2/SHA256SUMS> é obrigatório (selos aceitos v1.16 pinados: b5, b3, b3')");
  else pre.push(...validarSeloB3(resolve(caminhoSelo)));
  for (const [nome, caminho, esperado] of [
    ["--rotas", caminhoRotas, ROTAS_REAL_SHA256_D26],
    ["--mapa", caminhoMapa, MAPA_REAL_SHA256_D26],
  ]) {
    if (!existsSync(caminho) || !statSync(caminho).isFile()) { pre.push(`gate: ${nome} ausente (${caminho})`); continue; }
    const real = sha256Arquivo(caminho);
    if (real !== esperado) pre.push(`gate: ${nome} diverge do artefato congelado v1.16 (esperado ${esperado.slice(0, 12)}…, obtido ${real.slice(0, 12)}…)`);
  }
  let casosBytes;
  let casos;
  let rotas;
  let mapa;
  try {
    casosBytes = readFileSync(caminhoCasos);
    casos = JSON.parse(casosBytes.toString("utf8"));
  } catch (e) { pre.push(`gate: --casos inválido (${e.message})`); }
  try { rotas = JSON.parse(readFileSync(caminhoRotas, "utf8")); } catch (e) { pre.push(`gate: --rotas inválido (${e.message})`); }
  try { mapa = JSON.parse(readFileSync(caminhoMapa, "utf8")); } catch (e) { pre.push(`gate: --mapa inválido (${e.message})`); }
  if (!casos || !rotas || !mapa) {
    console.error(`GATE 144/144 REPROVADO (${pre.length}):`);
    for (const e of pre) console.error(` - ${e}`);
    return 1;
  }
  const erros = [
    ...pre,
    ...validarGate144(casos, rotas, mapa),
    ...verificarRodada144(resolve(caminhoRodada), casos, {
      casosSha256: createHash("sha256").update(casosBytes).digest("hex"),
      rotasSha256: sha256Arquivo(caminhoRotas),
    }),
  ];
  const unicos = [...new Set(erros)];
  if (unicos.length) {
    console.error(`GATE 144/144 REPROVADO (${unicos.length}):`);
    for (const e of unicos) console.error(` - ${e}`);
    return 1;
  }
  const h = CAMPOS_GATE.map((k) => `${k}=${casos[0][k]}`).join(" ");
  console.log(`GATE 144/144 OK (v1.16): ${ROTULO_COMPLETO}; rota→caso 100% coberto; rodada íntegra (${h}); --casos/hashes/selo conferidos (selos aceitos: ${SELOS_ACEITOS_D26.map((x) => String(x).slice(0, 12)).join(", ")}).`);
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

  // --- 1) validações estruturais (v1.2 mantidas) ---
  testar("rota nova sem caso", "rota SEM caso", () => {
    const r = clone(rotas); r.rotas.push({ metodo: "POST", padrao: "/v1/rota-nova-sem-teste", origem: "zona", superficie: "api_v1_int_v1" });
    return validarMapa(casos, r, mapa);
  });
  testar("rota só com controle positivo", "sem caso ADVERSARIAL NEGATIVO", () => {
    const cs = clone(casos); const key = "GET /api/v1/expedicao/orders";
    const pos = cs.find((c) => c.id === "ADV-API-P01"); pos.rotas.push(key);
    const m = clone(mapa); m.rotas[key] = ["ADV-API-P01"];
    return validarMapa(cs, rotas, m);
  });
  testar("superfície sem negativo", "sem caso adversarial negativo", () => {
    const cs = clone(casos).map((c) => c.superficie === "webhooks" && c.tipo === "negativo" ? { ...c, tipo: "positivo", efeito: "controle_positivo" } : c);
    return validarCasos(cs);
  });
  testar("PASS sem head/evidência", "exige head_zona", () => { const cs = clone(casos); cs[0].status = "PASS"; return validarCasos(cs); });
  testar("token_ref literal", "referência G2_", () => { const f = clone(fx); f.credenciais_e_tokens[0].token_ref = "valor-literal"; return validarFixtures(f); });
  testar("método incompatível rota×caso", "método DELETE", () => {
    const key = "DELETE /api/v1/expedicao/orders/:id";
    const cs = clone(casos); cs.find((c) => c.id === "ADV-API-17").rotas.push(key);
    const m = clone(mapa); m.rotas[key] = ["ADV-API-17"];
    return validarMapa(cs, rotas, m);
  });
  testar("superfície incompatível rota×caso", "superfície", () => {
    const key = "GET /api/v1/expedicao/orders/:id";
    const cs = clone(casos); const c = cs.find((x) => x.id === "ADV-CFG-01"); c.rotas.push(key); c.verbo = "GET";
    const m = clone(mapa); m.rotas[key] = ["ADV-API-01", "ADV-API-16", "ADV-API-17", "ADV-CFG-01"];
    return validarMapa(cs, rotas, m);
  });
  testar("fixture sem domínio", "domínio ausente", () => { const f = clone(fx); delete f.fixtures_dominio.notifications; return validarFixtures(f); });
  testar("mapa aponta rota inexistente", "rota inexistente", () => { const m = clone(mapa); m.rotas["GET /rota-que-nao-existe"] = ["ADV-API-01"]; return validarMapa(casos, rotas, m); });
  testar("caso declara rota real fora do mapa", "mapa não lista o caso", () => {
    const key = "GET /api/v1/expedicao-bff/orders/:id";
    const m = clone(mapa); m.rotas[key] = m.rotas[key].filter((id) => id !== "ADV-API-21");
    return validarMapa(casos, rotas, m);
  });

  // --- 2) base v1.16 (144/144 PASS) e mutações do gate ---
  const H = { zona: HEAD_ZONA_D26, nexus: HEAD_NEXUS_D26, base: HEAD_BASE_D26 };
  const DATA = "2026-12-27T18:00:00Z";
  function base144() {
    const cs = clone(casos);
    for (const c of cs) {
      c.head_zona = H.zona; c.head_nexus = H.nexus; c.head_base = H.base;
      c.data_utc = DATA; c.verificador = "Testes"; c.evidencia = `logs/${c.id}.log`;
      c.status = "PASS"; c.resultado = "PASS: asserções atendidas";
      c.saida = `probe sintetico 200 (${c.id})`;
      c.provas = [{ nome: "probe sintetico", status: 200 }];
      c.delta_B = { medido: true, protegidas: ["B", "SUSPENSA"], zero: true, alteradas: [] };
      delete c.ressalva;
    }
    return cs;
  }
  const base = validarGate144(base144(), rotas, mapa);
  if (base.length) falhas.push("base 144/144 válida foi reprovada: " + base[0]);
  mutacoes++;
  testar("gate 144 com 143/144 PASS (um NAO_MEDIDO)", "143/144 PASS", () => { const cs = base144(); const c = cs.find((x) => x.id === "ADV-API-01"); c.status = "NAO_MEDIDO"; return validarGate144(cs, rotas, mapa); });
  testar("gate 144 com ADV-API-01 PENDENTE", "somente PASS", () => { const cs = base144(); cs.find((c) => c.id === "ADV-API-01").status = "PENDENTE"; return validarGate144(cs, rotas, mapa); });
  testar("gate 144 com ADV-API-01 FAIL", "somente PASS", () => { const cs = base144(); cs.find((c) => c.id === "ADV-API-01").status = "FAIL"; return validarGate144(cs, rotas, mapa); });
  testar("gate 144 com ADV-AUTH-11 NAO_MEDIDO (motivo antigo)", "ADV-AUTH-11 precisa ser medido", () => { const cs = base144(); const c = cs.find((x) => x.id === AUTH11_ID); c.status = "NAO_MEDIDO"; c.ressalva = "sem_contrato_http_login_console_head_0b6b91d8"; return validarGate144(cs, rotas, mapa); });
  testar("gate 144 com ADV-AUTH-11 NAO_MEDIDO e 143 PASS", "143/144 PASS", () => { const cs = base144(); const c = cs.find((x) => x.id === AUTH11_ID); c.status = "NAO_MEDIDO"; c.ressalva = "sem_contrato_http_login_console_head_0b6b91d8"; return validarGate144(cs, rotas, mapa); });
  testar("gate 144 com fora_de_escopo proibido", "proibido", () => { const cs = base144(); cs.find((c) => c.id === "ADV-ADM-01").escopo_v1_11 = ESCOPO_FORA; return validarGate144(cs, rotas, mapa); });
  testar("gate 144 sem campo escopo", "escopo_v1_11 inválido/ausente", () => { const cs = base144(); delete cs.find((c) => c.id === "ADV-API-01").escopo_v1_11; return validarGate144(cs, rotas, mapa); });
  testar("gate 144 com evidência vazia", "sem evidencia", () => { const cs = base144(); cs.find((c) => c.id === "ADV-API-01").evidencia = ""; return validarGate144(cs, rotas, mapa); });
  testar("gate 144 com head divergente", "head congelado", () => { const cs = base144(); cs.find((c) => c.id === "ADV-API-01").head_nexus = "d".repeat(40); return validarGate144(cs, rotas, mapa); });
  testar("gate 144 com heads errados porém consistentes", "head congelado", () => { const cs = base144(); for (const c of cs) { c.head_zona = "e".repeat(40); c.head_nexus = "e".repeat(40); c.head_base = "e".repeat(40); } return validarGate144(cs, rotas, mapa); });
  testar("gate 144 com T2-READY-01 NAO_MEDIDO", "T2-READY-01", () => { const cs = base144(); const c = cs.find((x) => x.id === "T2-READY-01"); c.status = "NAO_MEDIDO"; return validarGate144(cs, rotas, mapa); });
  testar("gate 144 sem verificador", "sem verificador", () => { const cs = base144(); cs.find((c) => c.id === "ADV-API-01").verificador = ""; return validarGate144(cs, rotas, mapa); });
  testar("gate 144 sem saida", "sem saida", () => { const cs = base144(); cs.find((c) => c.id === "ADV-API-01").saida = "   "; return validarGate144(cs, rotas, mapa); });
  testar("gate 144 sem provas", "sem provas", () => { const cs = base144(); cs.find((c) => c.id === "ADV-API-01").provas = []; return validarGate144(cs, rotas, mapa); });
  testar("gate 144 com delta_B não medido", "delta_B", () => { const cs = base144(); cs.find((c) => c.id === "ADV-API-01").delta_B = { medido: false, motivo: "sem_fonte" }; return validarGate144(cs, rotas, mapa); });
  testar("gate 144 com delta_B não zero", "delta_B", () => { const cs = base144(); cs.find((c) => c.id === "ADV-API-01").delta_B = { medido: true, zero: false, alteradas: [{ empresa: "B" }] }; return validarGate144(cs, rotas, mapa); });
  testar("gate 144 com PASS e ressalva", "PASS com ressalva", () => { const cs = base144(); cs.find((c) => c.id === "ADV-API-01").ressalva = "ressalva x"; return validarGate144(cs, rotas, mapa); });

  // --- 3) selos pinados ---
  {
    const tmpSelo = join(tmpdir(), `g2-selo-fake-${process.pid}.txt`);
    writeFileSync(tmpSelo, "nao-e-o-selo-b3\n");
    mutacoes++;
    try {
      esperaErro(validarSeloB3(tmpSelo), "divergente", "selo divergente");
      esperaErro(validarSeloB3(join(tmpdir(), "g2-selo-inexistente-xyz")), "ausente", "selo ausente");
      esperaErro(validarSeloB3(tmpSelo, [SELO_B3_SHA256SUMS, SELO_B3P_SHA256SUMS]), "divergente", "selo desconhecido fora do conjunto");
    } catch (e) { falhas.push(`selo: exceção ${e.message}`); } finally { rmSync(tmpSelo, { force: true }); }
  }

  // --- 4) rodada 144/144 ---
  const dir = mkdtempSync(join(tmpdir(), "g2-rodada-selftest-"));
  try {
    const resumoOk = () => ({
      total: 144, PASS: 144, FAIL: 0, NAO_MEDIDO: 0, PENDENTE: 0,
      escopo: {
        implementado: { total: 144, PASS: 144, FAIL: 0, NAO_MEDIDO: 0, PENDENTE: 0 },
        fora_de_escopo: { total: 0, NAO_MEDIDO: 0, marcados_fora_de_escopo: 0 },
      },
    });
    const resultadosOk = (cs) => cs.map((c) => ({
      id: c.id, escopo: c.escopo_v1_11, status: c.status, resultado: c.resultado,
      evidencia: c.evidencia, verificador: c.verificador, data_utc: c.data_utc,
      head_zona: c.head_zona, head_nexus: c.head_nexus, head_base: c.head_base,
      ressalva: null, saida: c.saida, provas: [{ nome: "probe sintetico", status: 200 }],
      delta_B: { medido: true, protegidas: ["B", "SUSPENSA"], zero: true, alteradas: [] },
    }));
    const relOk = [
      "# Relatório sintético v1.16 (144/144)",
      `head_zona=${H.zona} head_nexus=${H.nexus} head_base=${H.base}`,
      ROTULO_COMPLETO,
      "",
    ].join("\n");
    const casosShaDe = (cs) => createHash("sha256").update(JSON.stringify(cs)).digest("hex");
    const escrever = (rel, res, cs) => {
      writeFileSync(join(dir, "RELATORIO.md"), rel);
      writeFileSync(join(dir, "RESULTADOS.json"), JSON.stringify(res, null, 2));
      writeFileSync(join(dir, "casos-atualizados-g2.json"), JSON.stringify(cs));
      const shaDe = (nome) => createHash("sha256").update(readFileSync(join(dir, nome))).digest("hex");
      writeFileSync(join(dir, "SHA256SUMS"), `${shaDe("RELATORIO.md")}  RELATORIO.md\n${shaDe("RESULTADOS.json")}  RESULTADOS.json\n${shaDe("casos-atualizados-g2.json")}  casos-atualizados-g2.json\n`);
    };
    const docOk = () => {
      const cs = base144();
      return {
        cs,
        res: {
          versao: "2.0", criterio: CRITERIO_V116, contrato_completo: "ATINGIDO", rotulo_honesto: ROTULO_COMPLETO,
          catalogo_sha256: CATALOGO_G2_SHA256_D26, fixtures_sha256: FIXTURES_G2_SHA256_D26, rotas_sha256: ROTAS_REAL_SHA256_D26,
          resumo: resumoOk(), resultados: resultadosOk(cs),
        },
      };
    };
    {
      const { cs, res } = docOk(); escrever(relOk, res, cs);
      const e = verificarRodada144(dir, cs, { casosSha256: casosShaDe(cs), rotasSha256: ROTAS_REAL_SHA256_D26 });
      if (e.length) falhas.push("rodada 144/144 base válida foi reprovada: " + e[0]);
      mutacoes++;
    }
    const testarRodada = (nome, msg, fn) => {
      mutacoes++;
      try {
        const { cs, res, rel = relOk, opts, depois } = fn();
        escrever(rel, res, cs);
        if (typeof depois === "function") depois();
        const o = opts ?? { casosSha256: casosShaDe(cs), rotasSha256: ROTAS_REAL_SHA256_D26 };
        esperaErro(verificarRodada144(dir, cs, o), msg, nome);
      } catch (e) { falhas.push(`${nome}: exceção ${e.message}`); }
    };
    testarRodada("rodada 144 com PASS=143 (uma NAO_MEDIDO)", "resumo", () => { const d = docOk(); d.res.resumo.PASS = 143; d.res.resumo.NAO_MEDIDO = 1; return d; });
    testarRodada("rodada 144 com resumo escopo implementado divergente", "resumo.escopo.implementado", () => { const d = docOk(); d.res.resumo.escopo.implementado.PASS = 143; return d; });
    testarRodada("rodada 144 com fora_de_escopo no resumo", "fora_de_escopo deve ser 0", () => { const d = docOk(); d.res.resumo.escopo.fora_de_escopo = { total: 1, NAO_MEDIDO: 1, marcados_fora_de_escopo: 1 }; return d; });
    testarRodada("rodada 144 com ADV-AUTH-11 NAO_MEDIDO no RESULTADOS", "exige PASS", () => { const d = docOk(); const r = d.res.resultados.find((x) => x.id === AUTH11_ID); r.status = "NAO_MEDIDO"; r.ressalva = "sem_contrato_http_login_console_head_0b6b91d8"; return d; });
    testarRodada("rodada 144 com ADV-ADM-01 FAIL no RESULTADOS", "exige PASS", () => { const d = docOk(); d.res.resultados.find((r) => r.id === "ADV-ADM-01").status = "FAIL"; return d; });
    testarRodada("rodada 144 sem registro", "sem registro para ADV-ADM-01", () => { const d = docOk(); d.res.resultados = d.res.resultados.filter((r) => r.id !== "ADV-ADM-01"); return d; });
    testarRodada("rodada 144 com escopo divergente no RESULTADOS", "escopo", () => { const d = docOk(); d.res.resultados.find((r) => r.id === "ADV-API-01").escopo = ESCOPO_FORA; return d; });
    testarRodada("rodada 144 sem criterio", "sem criterio", () => { const d = docOk(); delete d.res.criterio; return d; });
    testarRodada("rodada 144 com criterio antigo", "sem criterio", () => { const d = docOk(); d.res.criterio = "d16_escopo_implementado_56_57_v1.16"; return d; });
    testarRodada("rodada 144 com contrato_completo NAO_ATINGIDO", "contrato_completo=ATINGIDO", () => { const d = docOk(); d.res.contrato_completo = "NAO_ATINGIDO"; return d; });
    testarRodada("rodada 144 com rotulo_honesto antigo no RESULTADOS", "rotulo_honesto", () => { const d = docOk(); d.res.rotulo_honesto = "G2 escopo implementado (P1) — 56/56 executáveis PASS, 1 NAO_MEDIDO registrado (ADV-AUTH-11), 0 FAIL, 87/144 fora de escopo NAO_MEDIDO"; return d; });
    testarRodada("rodada 144 com d28 auth11 NAO_MEDIDO registrado", "auth11_nao_medido_registrado", () => { const d = docOk(); d.res.d28 = { auth11_nao_medido_registrado: true, motivo_auth11: "sem_contrato_http_login_console_head_0b6b91d8", executaveis_total: 56 }; return d; });
    testarRodada("rodada 144 sem rótulo completo no RELATORIO", "rótulo completo obrigatório", () => { const d = docOk(); d.rel = relOk.replace(ROTULO_COMPLETO, "G2 escopo implementado (P1) — 56/56 executáveis PASS, 1 NAO_MEDIDO registrado (ADV-AUTH-11), 0 FAIL, 87/144 fora de escopo NAO_MEDIDO"); return d; });
    testarRodada("rodada 144 com rótulo antigo 59/59 no RELATORIO", "rótulo antigo", () => { const d = docOk(); d.rel = `${relOk}\nG2 escopo implementado (P1) — 59/59 executáveis PASS (84/144 fora de escopo)\n`; return d; });
    testarRodada("rodada 144 com rótulo antigo 56/56 no RELATORIO", "rótulo antigo", () => { const d = docOk(); d.rel = `${relOk}\nG2 escopo implementado (P1) — 56/56 executáveis PASS (87/144 fora de escopo)\n`; return d; });
    testarRodada("rodada 144 com SHA inválido", "SHA-256 divergente", () => { const d = docOk(); d.depois = () => writeFileSync(join(dir, "RELATORIO.md"), `${relOk}\nadulterado`); return d; });
    testarRodada("rodada 144 sem head_nexus no relatório", "não cita head_nexus", () => { const d = docOk(); d.rel = relOk.replace(`head_nexus=${H.nexus} `, ""); return d; });
    testarRodada("rodada 144 sem provas no RESULTADOS", "sem provas", () => { const d = docOk(); d.res.resultados.find((r) => r.id === "ADV-API-01").provas = []; return d; });
    testarRodada("rodada 144 com delta_B não medido no RESULTADOS", "delta_B", () => { const d = docOk(); d.res.resultados.find((r) => r.id === "ADV-API-01").delta_B = { medido: false, motivo: "sem_fonte" }; return d; });
    testarRodada("rodada 144 com PASS e ressalva no RESULTADOS", "PASS com ressalva", () => { const d = docOk(); d.res.resultados.find((r) => r.id === "ADV-API-01").ressalva = "x"; return d; });
    testarRodada("rodada 144 sem verificador no RESULTADOS", "sem verificador", () => { const d = docOk(); d.res.resultados.find((r) => r.id === "ADV-API-01").verificador = ""; return d; });
    testarRodada("rodada 144 sem saida no RESULTADOS", "sem saida", () => { const d = docOk(); d.res.resultados.find((r) => r.id === "ADV-API-01").saida = ""; return d; });
    testarRodada("rodada 144 com --casos trocado", "--casos diverge", () => { const d = docOk(); d.opts = { casosSha256: "f".repeat(64), rotasSha256: ROTAS_REAL_SHA256_D26 }; return d; });
    testarRodada("rodada 144 com --rotas trocado", "rotas-real congelado", () => { const d = docOk(); d.opts = { rotasSha256: "0".repeat(64) }; return d; });
    testarRodada("rodada 144 sem casos-atualizados no SHA256SUMS", "SHA256SUMS não cobre casos-atualizados-g2.json", () => {
      const d = docOk();
      d.depois = () => {
        const shaDe = (nome) => createHash("sha256").update(readFileSync(join(dir, nome))).digest("hex");
        writeFileSync(join(dir, "SHA256SUMS"), `${shaDe("RELATORIO.md")}  RELATORIO.md\n${shaDe("RESULTADOS.json")}  RESULTADOS.json\n`);
      };
      return d;
    });
    testarRodada("rodada 144 com catalogo_sha256 divergente", "catalogo_sha256", () => { const d = docOk(); d.res.catalogo_sha256 = "0".repeat(64); return d; });
    testarRodada("rodada 144 com fixtures_sha256 divergente", "fixtures_sha256", () => { const d = docOk(); d.res.fixtures_sha256 = "0".repeat(64); return d; });
    testarRodada("rodada 144 com rotas_sha256 divergente", "rotas_sha256", () => { const d = docOk(); d.res.rotas_sha256 = "0".repeat(64); return d; });
    testarRodada("rodada 144 com head congelado divergente no RESULTADOS", "fora do head congelado v1.16", () => { const d = docOk(); d.res.resultados.find((r) => r.id === "ADV-API-01").head_base = "e".repeat(40); return d; });
  } finally { rmSync(dir, { recursive: true, force: true }); }

  if (falhas.length) { console.error("SELF-TEST FALHOU:", falhas); return 1; }
  console.log(`SELF-TEST OK: ${mutacoes} mutações reprovadas (v1.2 estruturais + v1.16 reaberta 144/144: gate só aceita 144/144 PASS; 143/144, ADV-AUTH-11 NAO_MEDIDO, PENDENTE, FAIL, fora_de_escopo, head divergente, sem prova/evidência/saída/delta_B e rótulos antigos/parciais vetados; rodada 144 íntegra; selos pinados).`);
  return 0;
}

const souModulo = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (souModulo) {
  if (flag("--self-test")) process.exit(selfTest());
  if (flag("--gate")) process.exit(rodarGate());
  process.exit(rodar());
}
