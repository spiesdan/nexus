// Redação de segredos/PII antes de qualquer persistência (logs, RESULTADOS, RELATORIO).
// Regra do protocolo §9: nenhum valor de token/segredo/HMAC/cookie em evidência;
// fixtures sintéticas (@example.invalid, SYNTH-*) são permitidas.

const PADRAO_EMAIL = /\b[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g;

function escaparRegex(texto) {
  return texto.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function criarRedator() {
  const segredos = new Set();

  function registrar(valor) {
    if (typeof valor === "string" && valor.length >= 6) segredos.add(valor);
    return valor;
  }

  function texto(entrada) {
    let s = entrada === undefined || entrada === null ? "" : String(entrada);
    // 1) valores literais conhecidos (mais longos primeiro, para não deixar pedaço)
    const ordenados = [...segredos].sort((a, b) => b.length - a.length);
    for (const segredo of ordenados) {
      s = s.replace(new RegExp(escaparRegex(segredo), "g"), "***");
    }
    // 2) padrões de cabeçalho, query, JSON e credenciais
    // Authorization preserva o esquema (Bearer/Basic/ApiKey) e mascara só o segredo.
    s = s.replace(
      /\b(authorization|proxy-authorization)\s*:\s*((?:bearer|basic|apikey)\s+)?[^\r\n]+/gi,
      (m, nome, esquema) => `${nome}: ${esquema ? `${esquema.trim()} ` : ""}***`,
    );
    s = s.replace(
      /\b(x-api-key|api-key|x-internal-secret|cookie|set-cookie|x-csrf-token|x-fleetbase-signature|signature)\s*:\s*[^\r\n]+/gi,
      "$1: ***",
    );
    s = s.replace(/\b(Bearer|Basic|ApiKey)\s+[A-Za-z0-9._~+/=-]+/gi, "$1 ***");
    s = s.replace(
      /([?&](?:token|pin|otp|api_key|apikey|access_token|refresh_token|authorization|signature|sig|secret|key|auth)=)[^&#\s]*/gi,
      "$1***",
    );
    s = s.replace(
      /(["'](?:token|access_token|refresh_token|secret|password|senha|authorization|cookie|signature|pin|api_key)["']\s*[:=]\s*["']?)[^"',\s}&]+/gi,
      "$1***",
    );
    s = s.replace(
      /\b(token|access_token|refresh_token|secret|password|senha|signature|pin|api_key)\s*([:=])\s*["']?[^"',\s}&]+/gi,
      "$1$2***",
    );
    s = s.replace(/\b(authorization|cookie)\s*=\s*(?:bearer\s+)?["']?[^"',\s}&]+/gi, "$1=***");
    s = s.replace(/\bt=\d{6,}\s*,\s*v1=[0-9a-f]{16,}\b/gi, "t=***,v1=***");
    s = s.replace(/\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\b/g, "***");
    s = s.replace(/\b(?:exs_|flb_|ndm_|sk_live_|sk_test_|ghp_|github_pat_)[A-Za-z0-9_-]{6,}\b/gi, "***");
    s = s.replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "***");
    s = s.replace(/\/public\/inspection\/[^/\s?"']+/gi, "/public/inspection/***");
    s = s.replace(/(\/webhooks\/fleetbase\/)[^/\s?"'#]+/gi, "$1***");
    // userinfo (usuário:senha) em URL HTTP(S) e Postgres — cobre também URL sem senha
    s = s.replace(/\b((?:https?|postgres(?:ql)?):\/\/)[^/\s@]*@/gi, "$1***@");
    // 3) PII: só domínios .invalid podem aparecer (fixtures sintéticas)
    s = s.replace(PADRAO_EMAIL, (m, dominio) => {
      const d = String(dominio).toLowerCase();
      if (d === "example.invalid" || d.endsWith(".invalid")) return m;
      return "***@***";
    });
    return s;
  }

  function valor(v) {
    if (typeof v === "string") return texto(v);
    if (Array.isArray(v)) return v.map(valor);
    if (v && typeof v === "object") {
      const saida = {};
      for (const [k, x] of Object.entries(v)) saida[k] = valor(x);
      return saida;
    }
    return v;
  }

  function contemSegredo(entrada) {
    if (typeof entrada !== "string" || entrada.length === 0) return false;
    for (const segredo of segredos) {
      if (entrada.includes(segredo)) return true;
    }
    return false;
  }

  return {
    registrar,
    texto,
    valor,
    contemSegredo,
    get quantidade() {
      return segredos.size;
    },
  };
}

/** Coleta os valores de ambiente que são segredo a partir das referências G2_* das fixtures. */
export function registrarSegredosDoAmbiente(redator, env, fixtures) {
  const refs = new Set();
  const visitar = (v) => {
    if (Array.isArray(v)) {
      for (const x of v) visitar(x);
      return;
    }
    if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) {
        if ((k === "token_ref" || k === "secret_ref") && typeof x === "string" && x.startsWith("G2_")) refs.add(x);
        visitar(x);
      }
    }
  };
  visitar(fixtures);
  for (const ref of refs) redator.registrar(env[ref]);
  for (const [chave, v] of Object.entries(env)) {
    if (!chave.startsWith("G2_")) continue;
    if (
      !/(TOKEN|SECRET|COOKIE|PASSWORD|SENHA|PIN|ASSERTION|CSRF|SIG|WEBHOOK_ROTA|KEYS|JWT|DB_URL|PASS)/i.test(chave)
    ) {
      continue;
    }
    redator.registrar(v);
  }
  return refs;
}
