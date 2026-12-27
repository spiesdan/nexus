#!/usr/bin/env node
// P7 (lado Nexus/BFF) — fonte de pós-condições de banco/auditoria para o runner
// (`G2_POS_CONDICOES_CMD`, `G2_POS_CONDICOES_URL` ou `G2_POS_CONDICOES_ARQUIVO`).
// Confere, SOMENTE por booleans/contagens, as sessões `exs_` (fixtures + sessão
// emitida pelo exchange identificada só pelo SHA-256), revogação/expiração,
// papel da membership em user_organizations (ADV-AUTH-07), tokens Fleetbase
// cifrados (A-03b), auditoria `expedicao.*` sem segredo e varredura de log/Sentry
// (ADV-API-21: só contagem de padrões de token/credencial, nunca o conteúdo).
//
// NUNCA lê nem imprime token/segredo: compara apenas SHA-256 do token das refs
// `G2_EXPEDICAO_BFF_SESSION_*` e do hash informado em `G2_SESSAO_TOKEN_HASH`
// (64 hex, nunca o token). A URL `G2_NEXUS_DB_URL` é convertida para variáveis
// libpq (PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE) e NUNCA vai no argv do
// `psql` nem em mensagem de erro; a sessão do filho recebe
// `PGOPTIONS='-c default_transaction_read_only=on'` e é conferida; erro do
// banco sai genérico (sem argv/stderr).
// Uso (papel read-only de staging; nunca produção):
//   G2_NEXUS_DB_URL=postgresql://... [G2_PSQL_BIN=psql] [G2_MAPA_USUARIOS=mapa.json] \
//   [G2_SESSAO_TOKEN_HASH=<sha256>] [G2_LOG_SCAN_ARQUIVO=export.txt | G2_LOG_SCAN_CMD="..."] \
//   node verificar-pos-condicoes-g2.mjs \
//     [--fixtures path] [--desde ISO] [--token-hash sha256] [--mapa path]
// Saída: JSON schema `g2-pos-condicoes-v1`; exit 0 se o banco respondeu, 2 em erro.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const AQUI = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const arg = (n, d) => {
  const i = args.indexOf(n);
  return i >= 0 && args[i + 1] ? args[i + 1] : d;
};
const FIX = resolve(arg("--fixtures", process.env.G2_FIXTURES || resolve(AQUI, "catalogo/fixtures-g2.json")));
const DESDE = arg("--desde", process.env.G2_POS_CONDICOES_DESDE || "");
const MAPA_PATH = arg("--mapa", process.env.G2_MAPA_USUARIOS || "");
const TOKEN_HASH =
  arg("--token-hash", process.env.G2_SESSAO_TOKEN_HASH || "") ||
  "";
const env = process.env;
const falha = (m) => {
  console.error(m);
  process.exit(2);
};
process.on("uncaughtException", () => {
  // Nunca imprime argv/stderr cru (poderia conter a URL com senha).
  falha("fail-closed: falha ao consultar o banco");
});
if (!env.G2_NEXUS_DB_URL || !/^postgres(ql)?:\/\//.test(env.G2_NEXUS_DB_URL)) {
  falha("fail-closed: G2_NEXUS_DB_URL ausente/invalida");
}
// Converte a URL em variáveis libpq: a senha vai só no ambiente do filho
// (nunca no argv nem em mensagem), e G2_NEXUS_DB_URL é removida do env do psql.
function configLibpq(dbUrl) {
  let u;
  try {
    u = new URL(dbUrl);
  } catch {
    falha("fail-closed: G2_NEXUS_DB_URL invalida");
  }
  if (u.protocol !== "postgres:" && u.protocol !== "postgresql:") {
    falha("fail-closed: G2_NEXUS_DB_URL invalida");
  }
  const pg = {
    PGHOST: u.hostname.replace(/^\[|\]$/g, ""),
    PGPORT: u.port || "5432",
    PGUSER: decodeURIComponent(u.username || ""),
    PGDATABASE: decodeURIComponent(u.pathname.replace(/^\//, "")),
    PGCONNECT_TIMEOUT: "10",
  };
  if (u.password) pg.PGPASSWORD = decodeURIComponent(u.password);
  for (const [k, v] of u.searchParams) {
    if (k === "sslmode") pg.PGSSLMODE = v;
    if (k === "service") pg.PGSERVICE = v;
  }
  return pg;
}
const pgEnv = configLibpq(env.G2_NEXUS_DB_URL);
const childEnv = { ...env, ...pgEnv };
delete childEnv.G2_NEXUS_DB_URL;
// Defesa extra: a sessão do psql nasce em transação somente leitura.
childEnv.PGOPTIONS = [env.PGOPTIONS, "-c default_transaction_read_only=on"].filter(Boolean).join(" ");
if (TOKEN_HASH && !/^[0-9a-f]{64}$/.test(TOKEN_HASH)) falha("fail-closed: G2_SESSAO_TOKEN_HASH invalido");
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
let fx;
try {
  fx = JSON.parse(readFileSync(FIX, "utf8"));
} catch {
  falha("fail-closed: fixtures ilegiveis");
}
let mapaUsuarios = {};
if (MAPA_PATH) {
  try {
    const m = JSON.parse(readFileSync(MAPA_PATH, "utf8"));
    if (m && typeof m === "object" && !Array.isArray(m)) mapaUsuarios = m;
  } catch {
    falha("fail-closed: G2_MAPA_USUARIOS ilegivel");
  }
}
const literal = (v) => `'${String(v).replace(/'/g, "''")}'`;
const psql = (sql) => {
  try {
    // Sem URL/credencial no argv: conexão só por variáveis libpq no env do filho.
    return execFileSync(env.G2_PSQL_BIN || "psql", ["-v", "ON_ERROR_STOP=1", "-At", "-F", "\t", "-c", sql], {
      encoding: "utf8",
      timeout: 30000,
      stdio: ["ignore", "pipe", "pipe"],
      env: childEnv,
    });
  } catch {
    // Mensagem genérica: não inclui argv, stderr nem a URL/senha.
    throw new Error("fail-closed: falha ao consultar o banco");
  }
};
// Falha fechado se a sessão não ficou somente leitura (PGOPTIONS/PG* do staging).
if (psql("SELECT current_setting('transaction_read_only');").trim() !== "on") {
  falha("fail-closed: sessao do banco nao esta em modo somente leitura");
}

const avisos = new Set();
const orgIds = new Map();
for (const c of fx.companies ?? []) {
  const rows = psql(`SELECT id::text FROM public.organizations WHERE slug = ${literal(c.slug)};`)
    .trim()
    .split("\n")
    .filter(Boolean);
  orgIds.set(c.ref, rows[0] || null);
}
let temTokens = false;
try {
  temTokens =
    psql("SELECT (to_regclass('public.expedicao_bff_tokens_fleetbase') IS NOT NULL)::text;").trim() === "true";
} catch {
  temTokens = false;
}
const filtroDesde = DESDE ? ` AND created_at >= ${literal(DESDE)}` : "";
if (DESDE) {
  try {
    new Date(DESDE).toISOString();
  } catch {
    falha("fail-closed: --desde invalido");
  }
}

function auditoriaSessao(sessaoId) {
  const rows = psql(
    `SELECT action, count(*)::text FROM public.api_audit_log WHERE resource_type = 'expedicao_sso_sessoes' AND resource_id = ${literal(sessaoId)}::uuid${filtroDesde} GROUP BY action ORDER BY action;`,
  )
    .trim()
    .split("\n")
    .filter(Boolean);
  const out = {};
  for (const l of rows) {
    const [a, n] = l.split("\t");
    out[a] = Number(n);
  }
  return out;
}

function tokensFleetbase(sessaoId) {
  if (!temTokens) return null;
  const t = psql(
    `SELECT count(*)::text,
       count(*) FILTER (WHERE revogado_em IS NOT NULL)::text,
       count(*) FILTER (WHERE token_cifrado IS NOT NULL
         AND octet_length(token_cifrado) BETWEEN 8 AND 8192
         AND octet_length(token_iv) = 12
         AND octet_length(token_tag) = 16
         AND char_length(btrim(token_kid)) BETWEEN 1 AND 64)::text,
       coalesce(bool_and(expira_em > created_at AND expira_em <= created_at + interval '51 minutes'), true)::text,
       coalesce(bool_or(revogado_em IS NULL AND expira_em > now()), false)::text,
       coalesce(bool_and(char_length(btrim(token_kid)) >= 1), true)::text
     FROM public.expedicao_bff_tokens_fleetbase WHERE session_id = ${literal(sessaoId)}::uuid;`,
  )
    .trim()
    .split("\t");
  return {
    total: Number(t[0] ?? 0),
    revogados: Number(t[1] ?? 0),
    cifrados: Number(t[2] ?? 0),
    ttl_ok: t[3] === "true",
    vigente: t[4] === "true",
    kid_presente: t[5] === "true",
  };
}

function lerSessaoPorHash(tokenHash) {
  const linha = psql(
    `SELECT id::text, organization_id::text, user_id::text, papel, company_uuid::text,
       cardinality(scope)::text, (expira_em <= now())::text, (revogado_em IS NOT NULL)::text,
       coalesce(revogado_motivo, '-') FROM public.expedicao_sso_sessoes WHERE token_hash = ${literal(tokenHash)};`,
  ).trim();
  if (!linha) return { existe: false, sessao: null };
  const partes = linha.split("\t");
  const [id, organization_id, user_id, papel, company_uuid, scope_n, expirada, revogada] = partes;
  const motivo = partes[8] ?? "";
  return {
    existe: true,
    sessao: {
      id,
      organization_id,
      user_id,
      papel,
      company_uuid,
      scope_count: Number(scope_n),
      expirada: expirada === "true",
      revogada: revogada === "true",
      motivo_revogacao_presente: motivo.length > 0 && motivo !== "-",
    },
  };
}

const sessoes = {};
for (const c of fx.credenciais_e_tokens ?? []) {
  if (c.tipo !== "sessao_bff" || !c.token_ref || !String(c.token_ref).startsWith("G2_EXPEDICAO_BFF_SESSION_")) continue;
  const token = env[c.token_ref];
  if (typeof token !== "string" || token.length === 0) {
    sessoes[c.token_ref] = { ref: c.ref, presente: false, existe: false };
    continue;
  }
  const hash = createHash("sha256").update(token, "utf8").digest("hex");
  const r = lerSessaoPorHash(hash);
  const userFixtureNaoUuid = !UUID_RE.test(String(c.usuario ?? ""));
  const esperadoUser = mapaUsuarios[c.usuario] ?? (UUID_RE.test(String(c.usuario ?? "")) ? c.usuario : null);
  if (!esperadoUser) avisos.add("fixture_user_id_nao_uuid_requer_G2_MAPA_USUARIOS");
  if (!r.existe) {
    sessoes[c.token_ref] = {
      ref: c.ref,
      presente: true,
      existe: false,
      user_id_fixture_nao_uuid: userFixtureNaoUuid,
    };
    continue;
  }
  const s = r.sessao;
  sessoes[c.token_ref] = {
    ref: c.ref,
    presente: true,
    existe: true,
    organization_ok: s.organization_id === (orgIds.get(c.company) ?? null),
    user_id_fixture_nao_uuid: userFixtureNaoUuid,
    user_id_ok: esperadoUser ? s.user_id === esperadoUser : null,
    papel: s.papel,
    scope_count: s.scope_count,
    company_uuid_ok: s.company_uuid === ((fx.companies ?? []).find((x) => x.ref === c.company)?.company_uuid ?? null),
    expirada: s.expirada,
    revogada: s.revogada,
    motivo_revogacao_presente: s.motivo_revogacao_presente,
    auditoria_sessao: auditoriaSessao(s.id),
    tokens_fleetbase: tokensFleetbase(s.id),
  };
}

// ADV-AUTH-07: papel atual da membership de cada usuário sintético na org da
// fixtures (user_organizations). Só papel/booleanos; nenhum dado pessoal.
const membros = {};
for (const u of fx.usuarios_console ?? []) {
  const orgId = orgIds.get(u.company) ?? null;
  const efetivo = mapaUsuarios[u.id] ?? (UUID_RE.test(String(u.id ?? "")) ? u.id : null);
  if (!efetivo || !orgId) {
    membros[u.id] = { existe: false, organization_ok: false, user_id_provido: Boolean(efetivo) };
    continue;
  }
  const linhaM = psql(
    `SELECT role, (revoked_at IS NOT NULL)::text, organization_id::text FROM public.user_organizations WHERE user_id = ${literal(efetivo)}::uuid AND organization_id = ${literal(orgId)}::uuid ORDER BY (revoked_at IS NULL) DESC, created_at DESC LIMIT 1;`,
  ).trim();
  if (!linhaM) {
    membros[u.id] = { existe: false, organization_ok: true, user_id_provido: true };
    continue;
  }
  const [papel, revogado, organization_id] = linhaM.split("\t");
  membros[u.id] = {
    existe: true,
    organization_ok: organization_id === orgId,
    papel,
    revogado: revogado === "true",
    user_id_provido: true,
  };
}

let sessaoEmitidaExchange = null;
if (TOKEN_HASH) {
  const r = lerSessaoPorHash(TOKEN_HASH);
  if (!r.existe) {
    sessaoEmitidaExchange = { ref: "sessao_emitida_exchange", somente_hash: true, existe: false };
  } else {
    const s = r.sessao;
    sessaoEmitidaExchange = {
      ref: "sessao_emitida_exchange",
      somente_hash: true,
      existe: true,
      organization_ok: orgIds.has("A") && s.organization_id === orgIds.get("A"),
      papel: s.papel,
      scope_count: s.scope_count,
      expirada: s.expirada,
      revogada: s.revogada,
      motivo_revogacao_presente: s.motivo_revogacao_presente,
      auditoria_sessao: auditoriaSessao(s.id),
      tokens_fleetbase: tokensFleetbase(s.id),
    };
  }
}

const auditRows = psql(
  `SELECT action, count(*)::text FROM public.api_audit_log WHERE action LIKE 'expedicao.%'${filtroDesde} GROUP BY action ORDER BY action;`,
)
  .trim()
  .split("\n")
  .filter(Boolean);
const auditoria = {};
for (const l of auditRows) {
  const [a, n] = l.split("\t");
  auditoria[a] = Number(n);
}
let vazou = false;
try {
  const n = psql(
    `SELECT count(*)::text FROM public.api_audit_log WHERE action LIKE 'expedicao.%'${filtroDesde}
      AND (coalesce(metadata::text, '') ~ 'exs_[A-Za-z0-9_-]{20,}'
        OR coalesce(metadata::text, '') ~ 'flb_[A-Za-z0-9_-]{8,}'
        OR coalesce(metadata::text, '') ~* '"(access_token|refresh_token|id_token|password|senha|secret)"[[:space:]]*:[[:space:]]*"');`,
  ).trim();
  vazou = Number(n) > 0;
} catch {
  vazou = true;
}

// ADV-API-21: varredura de log/Sentry (ou export equivalente) por formato de
// token/credencial. Só conta ocorrências por padrão; nunca imprime o conteúdo.
// Sem fonte configurada marca escaneado:false (o runner deixa NAO_MEDIDO).
const PADROES_LOG = {
  token_exs: /(?<![A-Za-z0-9_])exs_[A-Za-z0-9_-]{8,}/g,
  token_flb_ndm: /\b(?:flb|ndm)_[A-Za-z0-9_-]{8,}/g,
  token_sk: /\bsk_(?:live|test)_[A-Za-z0-9_-]{6,}/g,
  jwt: /\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}/g,
  bearer: /\bBearer\s+(?!\*\*\*)[A-Za-z0-9._~+/=-]{8,}/g,
  credencial_campo:
    /"(?:access_token|refresh_token|id_token|password|senha|secret|api_key|platform_token)"\s*:\s*"(?!\*\*\*)[^"]{8,}"/g,
};
let logsSentry = {
  escaneado: false,
  motivo: "G2_LOG_SCAN_ARQUIVO/CMD ausente",
  vazamentos: null,
  sem_segredo: null,
};
const logArq = env.G2_LOG_SCAN_ARQUIVO || "";
const logCmd = env.G2_LOG_SCAN_CMD || "";
if (logArq || logCmd) {
  let conteudo;
  let fonte;
  try {
    if (logArq) {
      conteudo = readFileSync(logArq, "utf8");
      fonte = "G2_LOG_SCAN_ARQUIVO";
    } else {
      conteudo = execFileSync("/bin/sh", ["-c", logCmd], {
        encoding: "utf8",
        timeout: 30000,
        maxBuffer: 64 * 1024 * 1024,
        stdio: ["ignore", "pipe", "ignore"],
      });
      fonte = "G2_LOG_SCAN_CMD";
    }
  } catch {
    falha("fail-closed: varredura de log/Sentry falhou");
  }
  const contagem = {};
  let total = 0;
  for (const [nome, re] of Object.entries(PADROES_LOG)) {
    const achados = conteudo.match(re);
    const n = achados ? achados.length : 0;
    contagem[nome] = n;
    total += n;
  }
  logsSentry = {
    escaneado: true,
    fonte,
    bytes_escaneados: Buffer.byteLength(conteudo, "utf8"),
    vazamentos: total,
    sem_segredo: total === 0,
    por_padrao: contagem,
  };
} else {
  avisos.add("varredura_log_sentry_nao_configurada");
}

const out = {
  schema: "g2-pos-condicoes-v1",
  origem: "verificar-pos-condicoes-g2.mjs",
  fixtures_versao: fx.versao,
  desde: DESDE || null,
  tabela_tokens_fleetbase_existe: temTokens,
  sessoes,
  membros,
  sessao_emitida_exchange: sessaoEmitidaExchange,
  auditoria_acoes: auditoria,
  auditoria_sem_segredo: !vazou,
  logs_sentry: logsSentry,
  avisos: [...avisos],
  nota: "Somente booleanos/contagens; nenhum token/segredo lido ou impresso. Token comparado apenas por SHA-256.",
};
process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
