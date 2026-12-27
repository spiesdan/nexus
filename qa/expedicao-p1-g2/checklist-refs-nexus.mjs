#!/usr/bin/env node
/* eslint-disable no-console -- CLI: saída JSON é o contrato com quem opera */
// P6 — checklist de presença das refs sintéticas do lado Nexus/BFF/SSO.
// NUNCA imprime valores de segredo: somente nomes, booleanos e contagens.
// Modos:
//   node checklist-refs-nexus.mjs [--fixtures <path>] [--modo runner|nexus-app] [--listar]
// Saída: JSON {schema, modo, total, presentes, ausentes, invalidos, segredos_curtos}.
// Exit 0 somente quando tudo presente e valido; exit 1 se faltar ou invalido.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const AQUI = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const arg = (n, d) => {
  const i = args.indexOf(n);
  return i >= 0 && args[i + 1] ? args[i + 1] : d;
};
const FIX = resolve(arg("--fixtures", process.env.G2_FIXTURES || resolve(AQUI, "catalogo/fixtures-g2.json")));
const MODO = arg("--modo", "runner");
const LISTAR = args.includes("--listar");
const env = process.env;

const RUNNER_REFS = [
  "G2_URL_ZONA",
  "G2_URL_BFF",
  "G2_ORIGEM_BFF",
  "G2_CSRF_TOKEN",
  "G2_COOKIE_SESSAO",
  "G2_WEBHOOK_ROTA_A1",
  "G2_WEBHOOK_ROTA_INATIVA_A",
];
const RUNNER_OPCIONAIS = [
  "G2_URL_PUBLICO",
  "G2_URL_EXCHANGE",
  "G2_CONTAGENS_CMD",
  "G2_CONTAGENS_URL",
  "G2_CONTAGENS_ARQUIVO",
  "G2_POS_CONDICOES_CMD",
  "G2_POS_CONDICOES_URL",
  "G2_POS_CONDICOES_ARQUIVO",
  "G2_NEXUS_DB_URL",
  "G2_SSO_JWT_KEYS",
  "G2_SSO_JWT_KID",
  "G2_ORGANIZACAO_A",
  "G2_ORGANIZACAO_B",
  "G2_ORGANIZACAO_SUSPENSA",
  "G2_MAPA_USUARIOS",
  "G2_OPERADOR",
  "G2_URL_ORIGEM_BFF",
];
const NEXUS_APP_OBRIGATORIAS = [
  "EXPEDICAO_CRED_AES_KEYS",
  "EXPEDICAO_SSO_JWT_KEYS",
  "EXPEDICAO_SSO_SERVICE_SECRET",
  "EXPEDICAO_SSO_SERVICE_SECRET_PREVIOUS",
  "EXPEDICAO_GATE_SIGNING_SECRET",
  "EXPEDICAO_GATE_COMPLEMENTO_URL",
  "EXPEDICAO_GATE_COMPLEMENTO_SECRET",
];
const NEXUS_APP_OPCIONAIS = [
  "EXPEDICAO_CRED_AES_KID",
  "EXPEDICAO_SSO_JWT_KID",
  "EXPEDICAO_SSO_RETENTION_DAYS",
  "EXPEDICAO_BFF_TOKENS_RETENTION_DAYS",
  "EXPEDICAO_BFF_ARQUIVOS_RETENTION_DAYS",
  "EXPEDICAO_ZONA_ORIGEM_PADRAO",
];
const SECRETOS_MIN32 = new Set([
  "G2_EXPEDICAO_SSO_SERVICE_SECRET",
  "G2_EXPEDICAO_SSO_SERVICE_SECRET_PREVIOUS",
  "EXPEDICAO_SSO_SERVICE_SECRET",
  "EXPEDICAO_SSO_SERVICE_SECRET_PREVIOUS",
  "EXPEDICAO_GATE_SIGNING_SECRET",
  "EXPEDICAO_GATE_COMPLEMENTO_SECRET",
  "G2_WEBHOOK_SECRET_A1",
  "G2_WEBHOOK_SECRET_B1",
  "G2_WEBHOOK_SECRET_ARCHIVED",
]);
const URL_VARS = new Set(["G2_URL_ZONA", "G2_URL_BFF", "G2_URL_PUBLICO", "G2_URL_EXCHANGE", "EXPEDICAO_GATE_COMPLEMENTO_URL"]);

const fx = JSON.parse(readFileSync(FIX, "utf8"));
const refsFx = new Set();
const andar = (x) => {
  if (Array.isArray(x)) return x.forEach(andar);
  if (x && typeof x === "object") {
    for (const [k, v] of Object.entries(x)) {
      if ((k === "token_ref" || k === "secret_ref") && typeof v === "string" && v.startsWith("G2_")) refsFx.add(v);
      else andar(v);
    }
  }
};
andar(fx);

let obrigatorias;
let opcionais;
if (MODO === "nexus-app") {
  obrigatorias = [...NEXUS_APP_OBRIGATORIAS];
  opcionais = [...NEXUS_APP_OPCIONAIS];
} else {
  obrigatorias = [...new Set([...refsFx, ...RUNNER_REFS])].sort();
  opcionais = [...RUNNER_OPCIONAIS];
}
if (LISTAR) {
  console.log(
    JSON.stringify(
      {
        schema: "g2-p6-refs-v1",
        modo: MODO,
        obrigatorias,
        opcionais,
        segredos_min32: [...SECRETOS_MIN32].filter((x) => obrigatorias.includes(x) || opcionais.includes(x)),
        nota: "Somente nomes; nenhum valor lido.",
      },
      null,
      2,
    ),
  );
  process.exit(0);
}
const presentes = [];
const ausentes = [];
const invalidos = [];
const segredos_curtos = [];
const isBase64Bytes32 = (v) => {
  try {
    const b = Buffer.from(v.replace(/^base64:/, ""), "base64");
    return b.length === 32;
  } catch {
    return false;
  }
};
for (const nome of obrigatorias) {
  const valor = env[nome];
  if (typeof valor !== "string" || valor.length === 0) {
    ausentes.push(nome);
    continue;
  }
  presentes.push(nome);
  if (SECRETOS_MIN32.has(nome) && valor.trim().length < 32) segredos_curtos.push(nome);
  if (URL_VARS.has(nome)) {
    try {
      const u = new URL(valor);
      if (!/^https?:$/.test(u.protocol)) invalidos.push(nome);
    } catch {
      invalidos.push(nome);
    }
  }
  if (nome === "EXPEDICAO_CRED_AES_KEYS") {
    try {
      const o = JSON.parse(valor);
      if (typeof o !== "object" || !o || typeof o.v1 !== "string" || !isBase64Bytes32(String(o.v1))) {
        invalidos.push(nome);
      }
    } catch {
      invalidos.push(nome);
    }
  }
  if (nome === "EXPEDICAO_SSO_JWT_KEYS") {
    try {
      const o = JSON.parse(valor);
      const kids = Object.keys(o || {});
      if (
        !kids.length ||
        kids.some((k) => !o[k] || typeof o[k].private_key_pem !== "string" || !["EdDSA", "ES256"].includes(o[k].alg))
      ) {
        invalidos.push(nome);
      }
    } catch {
      invalidos.push(nome);
    }
  }
  if (nome === "EXPEDICAO_SSO_SERVICE_SECRET_PREVIOUS" && valor === env.EXPEDICAO_SSO_SERVICE_SECRET) {
    invalidos.push(nome);
  }
}
const opcionais_presentes = opcionais.filter((n) => typeof env[n] === "string" && env[n].length > 0);
const out = {
  schema: "g2-p6-checklist-v1",
  modo: MODO,
  fixtures_versao: fx.versao,
  total_obrigatorias: obrigatorias.length,
  presentes: presentes.length,
  ausentes,
  invalidos,
  segredos_curtos,
  opcionais_presentes,
  nota: "Somente nomes/booleanos; nenhum valor de ref ou segredo foi lido para a saida.",
};
console.log(JSON.stringify(out, null, 2));
process.exit(ausentes.length || invalidos.length || segredos_curtos.length ? 1 : 0);
