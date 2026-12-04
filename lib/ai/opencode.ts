/**
 * O ENDEREÇO E O CABEÇALHO DA OPENCODE (Go/Zen).
 *
 * A Go fala a API da OpenAI em `https://opencode.ai/zen/go/v1`, com Bearer, e
 * exige um `x-opencode-session` estável na chamada. Não há razão para esse
 * valor carregar dado de pessoa: ele identifica a SESSÃO de uso, não quem é o
 * operador. Derivamos do próprio segredo, de forma determinística, sem guardar
 * nada novo.
 *
 * A derivação é FNV-1a pura (sem `node:crypto`) porque o registry do agente
 * roda no runtime EDGE: importar `node:crypto` ali derrubaria o bundle. O
 * header não é segredo — é um identificador de sessão —, então um hash
 * não-criptográfico basta e mantém a chave fora do valor.
 */
export const OPENCODE_BASE_URL = "https://opencode.ai/zen/go/v1";

function hash32(texto: string, semente = 2166136261): string {
  let h = semente >>> 0;
  for (let i = 0; i < texto.length; i += 1) {
    h ^= texto.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/** `x-opencode-session` estável, sem dado pessoal e sem revelar a chave. */
export function sessaoDoOpenCode(apiKey: string): string {
  const base = `opencode:session:${apiKey}`;
  return `${hash32(base)}${hash32(`${base}:2`)}`;
}

export function cabecalhosDoOpenCode(apiKey: string): Record<string, string> {
  return { "x-opencode-session": sessaoDoOpenCode(apiKey) };
}
