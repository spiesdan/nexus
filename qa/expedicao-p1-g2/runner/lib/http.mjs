import { ErroMedicao, SemAmbienteError } from "./erros.mjs";

/**
 * Resolve a credencial pelo `ref` das fixtures (ou direto pelo nome G2_* do ambiente).
 * O mapa tipo->transporte é o default do runner; o contrato do head pode sobrescrever
 * por probe (cabecalhos) ou pelas variáveis G2_COOKIE_SESSAO / G2_ORIGEM_BFF / G2_CSRF_TOKEN.
 * O valor nunca entra em log nem em mensagem de erro.
 */
export function montarCredenciais(fixtures) {
  const mapa = new Map();
  for (const c of fixtures?.credenciais_e_tokens ?? []) {
    if (!c?.ref || !c?.token_ref) continue;
    mapa.set(c.ref, { tipo: c.tipo, ref: c.token_ref, company: c.company });
  }
  return mapa;
}

export function resolverAuth(ator, { credenciais, env }) {
  if (!ator) return { headers: {}, tipo: "anonimo", ref: null };
  const cred = credenciais.get(ator) ?? (String(ator).startsWith("G2_") ? { tipo: "direto", ref: ator } : null);
  if (!cred) throw new SemAmbienteError(`ator_desconhecido:${ator}`);
  const valor = env[cred.ref];
  if (typeof valor !== "string" || valor.length === 0) throw new SemAmbienteError(`ref_ausente:${cred.ref}`);
  if (cred.tipo === "sessao_console") {
    const nomeCookie = env.G2_COOKIE_SESSAO || "nexus_session";
    return { headers: { Cookie: `${nomeCookie}=${valor}` }, tipo: cred.tipo, ref: cred.ref };
  }
  return { headers: { Authorization: `Bearer ${valor}` }, tipo: cred.tipo, ref: cred.ref };
}

export async function requisitar({ url, metodo = "GET", headers = {}, body, timeoutMs = 15000 }) {
  const inicio = performance.now();
  let resp;
  try {
    resp = await fetch(url, {
      method: metodo,
      headers,
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    const nome = e?.name ?? "";
    if (nome === "TimeoutError" || nome === "AbortError") throw new ErroMedicao("medicao:timeout");
    throw new ErroMedicao("medicao:fetch_falhou");
  }
  let buffer;
  try {
    buffer = Buffer.from(await resp.arrayBuffer());
  } catch {
    throw new ErroMedicao("medicao:falha_ao_ler_corpo");
  }
  const ms = performance.now() - inicio;
  const cabecalhosResposta = {};
  resp.headers.forEach((v, k) => {
    cabecalhosResposta[k.toLowerCase()] = v;
  });
  return { status: resp.status, headers: cabecalhosResposta, bytes: buffer.length, texto: buffer.toString("utf8"), buffer, ms };
}
