// P7 (lado Nexus/BFF) — emissor de asserção SSO sintética + troca no endpoint
// interno `POST /api/internal/expedicao/sso/exchange` para o runner provar
// login/emissão `exs_` -> consumo no BFF -> logout/revogação (ADV-AUTH-P01).
// A chave privada é a chave SINTÉTICA do staging (ref `G2_SSO_JWT_KEYS`, mesmo
// JSON de `EXPEDICAO_SSO_JWT_KEYS`); nunca há chave/segredo default. O token
// `exs_` devolvido fica só em memória, é registrado no redator e nunca vai
// para prova/log/RELATORIO; a pós-condição recebe apenas o SHA-256.
import { createHash, createPrivateKey, randomUUID, sign as cryptoSign } from "node:crypto";
import { readFileSync } from "node:fs";

import { FalhaCasoError, SemAmbienteError } from "./erros.mjs";

const ALGOS = new Set(["EdDSA", "ES256"]);
const TOKEN_EXS_RE = /^exs_[A-Za-z0-9_-]{40,}$/;
const SCOPES_POR_PAPEL = {
  viewer: ["expedicao:read"],
  agent: ["expedicao:read", "expedicao:write", "expedicao:dispatch"],
  manager: ["expedicao:read", "expedicao:write", "expedicao:dispatch", "expedicao:manage"],
};
const ORG_REFS = { A: "G2_ORGANIZACAO_A", B: "G2_ORGANIZACAO_B", SUSPENSA: "G2_ORGANIZACAO_SUSPENSA" };
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function b64url(data) {
  return Buffer.from(data).toString("base64url");
}

/** Lê o mapa fixture-user-id -> UUID Nexus (arquivo JSON em G2_MAPA_USUARIOS). */
export function lerMapaUsuarios(env) {
  if (!env.G2_MAPA_USUARIOS) return null;
  try {
    const doc = JSON.parse(readFileSync(env.G2_MAPA_USUARIOS, "utf8"));
    return doc && typeof doc === "object" && !Array.isArray(doc) ? doc : null;
  } catch {
    return null;
  }
}

export function configExchange(env, companyRef, usuarioFixture) {
  const faltas = [];
  const orgRef = ORG_REFS[companyRef];
  if (!orgRef) faltas.push(`company_invalida:${companyRef}`);
  if (!env.G2_SSO_JWT_KEYS) faltas.push("G2_SSO_JWT_KEYS");
  if (orgRef && !env[orgRef]) faltas.push(orgRef);
  if (!env.G2_EXPEDICAO_SSO_SERVICE_SECRET) faltas.push("G2_EXPEDICAO_SSO_SERVICE_SECRET");
  // O exchange usa G2_URL_EXCHANGE quando definido (ver motor.mjs); a sessão BFF
  // e o logout continuam em G2_URL_BFF.
  if (!env.G2_URL_BFF) faltas.push("G2_URL_BFF");
  // Com fixtures v1.6 (UUID) o mapa é opcional (override); fixtures v1.5 `u000…`
  // não-UUID exigem G2_MAPA_USUARIOS com o UUID semeado no Nexus.
  const mapa = lerMapaUsuarios(env);
  const mapaValido =
    !!mapa && typeof mapa[usuarioFixture] === "string" && UUID_RE.test(mapa[usuarioFixture]);
  const fixtureUuid = UUID_RE.test(String(usuarioFixture ?? ""));
  if (!mapaValido && !fixtureUuid) faltas.push("G2_MAPA_USUARIOS");
  return faltas;
}

/**
 * Gera asserção JWT assimétrica curta (padrão EdDSA/ES256, exp <= 60 s,
 * jti one-time) com os claims fechados do contrato do exchange.
 */
export function gerarAssercaoSsoSintetica({
  env,
  fx,
  companyRef,
  usuarioFixture,
  papel,
  agoraSeg = Math.floor(Date.now() / 1000),
  ttlSeg = 45,
  jti = randomUUID(),
}) {
  const faltas = configExchange(env, companyRef, usuarioFixture);
  if (faltas.length) throw new SemAmbienteError(`depende:exchange_config_ausente:${faltas.join(",")}`);
  const mapa = lerMapaUsuarios(env);
  const doMapa = mapa?.[usuarioFixture];
  const sub =
    typeof doMapa === "string" && UUID_RE.test(doMapa)
      ? doMapa
      : UUID_RE.test(String(usuarioFixture ?? ""))
        ? usuarioFixture
        : null;
  if (!sub) {
    throw new SemAmbienteError(`depende:exchange_mapa_usuario_ausente:${usuarioFixture}`);
  }
  const company = (fx.companies ?? []).find((c) => c.ref === companyRef);
  if (!company || !UUID_RE.test(String(company.company_uuid ?? ""))) {
    throw new SemAmbienteError(`depende:exchange_company_ausente:${companyRef}`);
  }
  const orgId = env[ORG_REFS[companyRef]];
  if (!UUID_RE.test(String(orgId))) throw new SemAmbienteError(`depende:exchange_org_id_invalido:${companyRef}`);
  const scope = SCOPES_POR_PAPEL[papel];
  if (!scope) throw new SemAmbienteError(`depende:exchange_papel_invalido:${papel}`);

  let chaves;
  try {
    chaves = JSON.parse(env.G2_SSO_JWT_KEYS);
  } catch {
    throw new SemAmbienteError("depende:exchange_chave_json_invalido");
  }
  const kid = String(env.G2_SSO_JWT_KID || "v1").trim() || "v1";
  const entrada = chaves?.[kid];
  if (!entrada || !ALGOS.has(entrada.alg) || typeof entrada.private_key_pem !== "string") {
    throw new SemAmbienteError(`depende:exchange_chave_kid_ausente:${kid}`);
  }
  let chave;
  try {
    chave = createPrivateKey(entrada.private_key_pem);
  } catch {
    throw new SemAmbienteError("depende:exchange_chave_privada_invalida");
  }
  if (entrada.alg === "EdDSA" && chave.asymmetricKeyType !== "ed25519") {
    throw new SemAmbienteError("depende:exchange_chave_nao_ed25519");
  }
  if (
    entrada.alg === "ES256" &&
    (chave.asymmetricKeyType !== "ec" || chave.asymmetricKeyDetails?.namedCurve !== "prime256v1")
  ) {
    throw new SemAmbienteError("depende:exchange_chave_nao_p256");
  }

  const claims = {
    iss: "nexus",
    aud: "expedicao",
    sub,
    company_uuid: company.company_uuid,
    org_id: orgId,
    role: papel,
    scope: [...scope],
    jti,
    iat: agoraSeg,
    nbf: agoraSeg,
    exp: agoraSeg + Math.min(Math.max(Number(ttlSeg) || 45, 5), 60),
  };
  const cabecalho = { alg: entrada.alg, kid, typ: "JWT" };
  const entradaAssinada = `${b64url(JSON.stringify(cabecalho))}.${b64url(JSON.stringify(claims))}`;
  let assinatura;
  try {
    if (entrada.alg === "EdDSA") {
      assinatura = cryptoSign(null, Buffer.from(entradaAssinada, "utf8"), chave);
    } else {
      assinatura = cryptoSign("sha256", Buffer.from(entradaAssinada, "utf8"), {
        key: chave,
        dsaEncoding: "ieee-p1363",
      });
    }
  } catch {
    throw new SemAmbienteError("depende:exchange_falha_ao_assinar");
  }
  return {
    assertion: `${entradaAssinada}.${b64url(assinatura)}`,
    claims,
    kid,
    alg: entrada.alg,
    jti,
  };
}

export function hashTokenSessao(token) {
  return createHash("sha256").update(String(token), "utf8").digest("hex");
}

/**
 * Emite uma sessão `exs_` via exchange usando asserção sintética válida.
 * A chamada HTTP é uma sonda registrada no manifesto (rota
 * `POST /api/internal/expedicao/sso/exchange`); o token não é persistido em
 * `provas` e é imediatamente registrado no redator.
 */
export async function emitirSessaoViaExchange(ctx, { companyRef = "A", usuarioFixture, papel = "manager" }) {
  const { assertion, claims, jti, kid } = gerarAssercaoSsoSintetica({
    env: ctx.env,
    fx: ctx.fx,
    companyRef,
    usuarioFixture,
    papel,
  });
  const resp = await ctx.probe({
    nome: "POST /api/internal/expedicao/sso/exchange com asserção sintética válida",
    rota: "POST /api/internal/expedicao/sso/exchange",
    metodo: "POST",
    cabecalhos: {
      "x-internal-secret": ctx.env.G2_EXPEDICAO_SSO_SERVICE_SECRET,
      "Content-Type": "application/json",
    },
    corpo: { assertion },
    // 404 (ingress principal sem /api/internal/**, ou listener exchange-only
    // ausente/errado) é ausência de ambiente, nunca PASS: vira NAO_MEDIDO abaixo.
    status: [200, 404],
  });
  if (resp.status === 404) {
    throw new SemAmbienteError("depende:exchange_nao_publicado_404");
  }
  const cache = String(resp.headers?.["cache-control"] ?? "");
  if (!/\bno-store\b/i.test(cache)) throw new FalhaCasoError("exchange_sem_no_store");
  let json;
  try {
    json = JSON.parse(resp.texto);
  } catch {
    throw new FalhaCasoError("exchange_resposta_nao_json");
  }
  const data = json?.data;
  if (!data || typeof data.token !== "string" || !TOKEN_EXS_RE.test(data.token)) {
    throw new FalhaCasoError("exchange_token_exs_ausente_ou_invalido");
  }
  if (typeof ctx.registrarSegredo === "function") ctx.registrarSegredo(data.token);
  const expiresIn = Number(data.expires_in);
  if (!Number.isFinite(expiresIn) || expiresIn < 60 || expiresIn > 1800) {
    throw new FalhaCasoError("exchange_expires_in_fora_do_contrato");
  }
  if (data.token_type !== undefined && data.token_type !== "expedicao_sessao") {
    throw new FalhaCasoError("exchange_token_type_inesperado");
  }
  return {
    token: data.token,
    tokenHash: hashTokenSessao(data.token),
    expiresIn,
    expiraEm: typeof data.expira_em === "string" ? data.expira_em : null,
    jti,
    kid,
    claims,
  };
}
