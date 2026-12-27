#!/usr/bin/env node
// Gera os segredos SINTÉTICOS locais do staging G2 em `.env.staging` (interpolação
// do compose) e `.env.staging.app` (ambiente do app/worker/scheduler). Ambos são
// ignorados pelo git (.env*). Nenhum valor é impresso em stdout/stderr.
// Uso: node staging/g2/prepare-env.mjs [--force]
import { generateKeyPairSync, createHmac, randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const envComposePath = join(here, ".env.staging");
const envAppPath = join(here, ".env.staging.app");
const force = process.argv.includes("--force");

if (!force && (existsSync(envComposePath) || existsSync(envAppPath))) {
  console.error("prepare-env: .env.staging/.env.staging.app já existem; use --force para regenerar.");
  process.exit(1);
}

const hex = (bytes) => randomBytes(bytes).toString("hex");
const b64url = (buf) => Buffer.from(buf).toString("base64url");
const b64 = (bytes) => randomBytes(bytes).toString("base64");

function jwtHs256(secret, role) {
  const header = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const now = Math.floor(Date.now() / 1000);
  const payload = b64url(
    JSON.stringify({ iss: "supabase", ref: "g2-staging", role, iat: now, exp: 4102444800 }),
  );
  const sig = b64url(createHmac("sha256", secret).update(`${header}.${payload}`).digest());
  return `${header}.${payload}.${sig}`;
}

const supabaseDbPassword = hex(24);
const supabaseJwtSecret = b64url(randomBytes(48));
const supabaseAnonKey = jwtHs256(supabaseJwtSecret, "anon");
const supabaseServiceRoleKey = jwtHs256(supabaseJwtSecret, "service_role");
const redisPassword = hex(24);
const srhToken = hex(32);

const { privateKey } = generateKeyPairSync("ed25519");
const ssoPrivatePem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const ssoJwtKeys = JSON.stringify({
  v1: { alg: "EdDSA", private_key_pem: ssoPrivatePem },
});
const credAesKeys = JSON.stringify({ v1: b64(32) });

const composeImage = (name, fallback) => {
  const value = process.env[name];
  if (typeof value === "string" && value.trim().length > 0) return value.trim();
  if (existsSync(envComposePath)) {
    const line = readFileSync(envComposePath, "utf8")
      .split("\n")
      .find((l) => l.startsWith(`${name}=`));
    if (line) return line.slice(name.length + 1).trim();
  }
  return fallback;
};

const comumPath = join(here, "..", "..", "hostgator-setup-kit", "_common.sh");
const imgNsMatch = readFileSync(comumPath, "utf8").match(/^IMG_NS="([^"]+)"$/m);
if (!imgNsMatch?.[1]) {
  console.error("prepare-env: IMG_NS não encontrado em hostgator-setup-kit/_common.sh.");
  process.exit(1);
}
const imgNs = imgNsMatch[1];

const nexusImage = composeImage("G2_NEXUS_IMAGE", `${imgNs}/nexus@sha256:PREENCHER_DIGEST`);
const workerImage = composeImage("G2_NEXUS_WORKER_IMAGE", `${imgNs}/nexus-worker@sha256:PREENCHER_DIGEST`);
const schedulerImage = composeImage("G2_NEXUS_SCHEDULER_IMAGE", `${imgNs}/nexus-scheduler@sha256:PREENCHER_DIGEST`);

const composeEnv = `# Gerado por staging/g2/prepare-env.mjs — SINTÉTICO, não usar em produção.
# Este arquivo é ignorado pelo git e não contém valor real.
G2_INGRESS_PORT=${process.env.G2_INGRESS_PORT ?? "8089"}
G2_EXCHANGE_LOOPBACK_PORT=${process.env.G2_EXCHANGE_LOOPBACK_PORT ?? "18081"}
G2_SUPABASE_PORT=${process.env.G2_SUPABASE_PORT ?? "54421"}
G2_NEXUS_IMAGE=${nexusImage}
G2_NEXUS_WORKER_IMAGE=${workerImage}
G2_NEXUS_SCHEDULER_IMAGE=${schedulerImage}
G2_SUPABASE_DB_PASSWORD=${supabaseDbPassword}
G2_SUPABASE_JWT_SECRET=${supabaseJwtSecret}
G2_SUPABASE_ANON_KEY=${supabaseAnonKey}
G2_SUPABASE_SERVICE_ROLE_KEY=${supabaseServiceRoleKey}
G2_REALTIME_SECRET_KEY_BASE=${hex(32)}
G2_REALTIME_DB_ENC_KEY=${hex(8)}
G2_STORAGE_S3_ACCESS_KEY_ID=${hex(16)}
G2_STORAGE_S3_ACCESS_KEY_SECRET=${hex(32)}
G2_REDIS_PASSWORD=${redisPassword}
G2_SRH_TOKEN=${srhToken}
`;

const appEnv = `# Gerado por staging/g2/prepare-env.mjs — SINTÉTICO, não usar em produção.
# Ambiente do app/worker/scheduler do staging G2 (ignorado pelo git).
NODE_ENV=production
HOSTNAME=0.0.0.0
PORT=3000
APP_VERSION=staging-g2
SENTRY_DSN=off
SUPABASE_IMAGE_TRANSFORM=off
MERCOS_PAUSADO=true
NUVEMSHOP_ENABLED=false
NEXT_PUBLIC_SUPABASE_URL=http://g2-kong:8000
NEXT_PUBLIC_SUPABASE_ANON_KEY=${supabaseAnonKey}
SUPABASE_SERVICE_ROLE_KEY=${supabaseServiceRoleKey}
SUPABASE_DB_URL=postgresql://postgres:${supabaseDbPassword}@g2-db:5432/postgres
INTERNAL_SECRET=${hex(32)}
INTERNAL_CRON_SECRET=${hex(32)}
CPF_ENCRYPTION_KEY=${b64(32)}
AI_CRED_AES_KEY=${b64(32)}
WAHA_BYO_ENCRYPTION_KEY=${b64(32)}
IMPERSONATE_COOKIE_SECRET=${hex(32)}
LGPD_SIGNING_KEY=${hex(32)}
ORCAMENTO_CODE_PEPPER=${hex(32)}
AI_QUERY_LOG_PEPPER=${hex(32)}
WAHA_API_BASE_URL=http://g2-waha.invalid
WAHA_API_KEY=SYNTH-G2-WAHA-KEY
WAHA_WEBHOOK_BASE_URL=http://127.0.0.1:8089
WAHA_HMAC_SECRET=${hex(32)}
WAHA_WEBHOOK_REQUIRE_SIGNATURE=false
UPSTASH_REDIS_REST_URL=http://g2-srh:80
UPSTASH_REDIS_REST_TOKEN=${srhToken}
EXPEDICAO_CRED_AES_KEYS=${credAesKeys}
EXPEDICAO_CRED_AES_KID=v1
EXPEDICAO_SSO_JWT_KEYS=${ssoJwtKeys}
EXPEDICAO_SSO_JWT_KID=v1
EXPEDICAO_SSO_SERVICE_SECRET=${hex(32)}
EXPEDICAO_SSO_SERVICE_SECRET_PREVIOUS=${hex(32)}
EXPEDICAO_SSO_RETENTION_DAYS=7
EXPEDICAO_BFF_TOKENS_RETENTION_DAYS=7
EXPEDICAO_BFF_ARQUIVOS_RETENTION_DAYS=30
EXPEDICAO_ZONA_ORIGEM_PADRAO=https://zona.g2.invalid
EXPEDICAO_GATE_SIGNING_SECRET=${hex(32)}
EXPEDICAO_GATE_COMPLEMENTO_URL=https://nexus-gate.g2.invalid/complemento
EXPEDICAO_GATE_COMPLEMENTO_SECRET=${hex(32)}
NEXT_PUBLIC_APP_URL=http://127.0.0.1:8089
NEXT_PUBLIC_ADMIN_URL=http://127.0.0.1:8089
`;

writeFileSync(envComposePath, composeEnv, { mode: 0o600 });
writeFileSync(envAppPath, appEnv, { mode: 0o600 });
chmodSync(envComposePath, 0o600);
chmodSync(envAppPath, 0o600);
console.log("prepare-env: segredos sintéticos gravados em .env.staging e .env.staging.app (valores não exibidos).");
