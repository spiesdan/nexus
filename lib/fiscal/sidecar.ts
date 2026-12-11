/**
 * O CANO COMUM ATÉ O SIDECAR FISCAL.
 *
 * Toda rota do sidecar (`fiscal/sidecar/`) recebe o mesmo envelope: a
 * configuração do emitente com ambiente/CNPJ/IE/UF e o certificado como o
 * sidecar o vê (`/certs/...`). O que muda entre `/emitir`, `/cancelar` e
 * `/consultar` é só o corpo específico da operação.
 *
 * Existe porque a duplicação daqui não era inofensiva: um cliente que montasse
 * o envelope por conta própria esqueceria `caminhoDoCertificado` e mandaria o
 * nome que o app guarda — que o sidecar recusa por não estar dentro de
 * `/certs/`. Um lugar só evita esse defeito de novo.
 */

export interface ContextoDoSidecar {
  ambiente: string;
  cnpj: string;
  razao: string;
  ie: string;
  uf: string;
  /** O nome que o app guarda — suficiente para a tela, não para o sidecar. */
  certificadoPath: string;
  senhaCertificado: string;
  /**
   * O certificado COMO O SIDECAR VÊ (`/certs/{orgId}/certificado.pfx`).
   * Quando ausente, cai no nome guardado (o sidecar valida e recusa se for
   * caminho fora de `/certs/`, em vez de abrir outro arquivo).
   */
  caminhoDoCertificado?: string | null;
}

export function baseESegredo(): { base: string; segredo: string } | { erro: string } {
  const base = process.env.FISCAL_SIDECAR_URL?.trim();
  const segredo = process.env.FISCAL_SIDECAR_SECRET?.trim();
  if (!base || !segredo) {
    return { erro: "Sidecar fiscal fora do ar (FISCAL_SIDECAR_URL/SECRET ausentes)." };
  }
  return { base: base.replace(/\/$/, ""), segredo };
}

/**
 * Chamada crua ao sidecar. Devolve `null` em rede fora, timeout ou corpo que
 * não é JSON — quem chama decide o desfecho e nunca trata `null` como sucesso.
 */
export async function chamarSidecar<T>(
  rota: string,
  corpo: unknown,
  limiteMs = 120000,
): Promise<T | null> {
  const r = await chamarSidecarDetalhado<T>(rota, corpo, limiteMs);
  return r.corpo;
}

/**
 * A mesma chamada, mas com o status HTTP e a marca de falha de transporte.
 * A política de retry precisa dos dois para separar "a SEFAZ respondeu" de
 * "não houve resposta" — `chamarSidecar` devolvendo só o corpo perdia isso.
 */
export async function chamarSidecarDetalhado<T>(
  rota: string,
  corpo: unknown,
  limiteMs = 120000,
): Promise<{ corpo: T | null; status: number | null; falhaDeTransporte: boolean }> {
  const cfg = baseESegredo();
  if ("erro" in cfg) return { corpo: null, status: null, falhaDeTransporte: true };
  const controle = new AbortController();
  const limite = setTimeout(() => controle.abort(), limiteMs);
  try {
    const res = await fetch(`${cfg.base}${rota}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Fiscal-Secret": cfg.segredo },
      body: JSON.stringify(corpo),
      signal: controle.signal,
    });
    const json = (await res.json().catch(() => null)) as T | null;
    return { corpo: json, status: res.status, falhaDeTransporte: false };
  } catch {
    return { corpo: null, status: null, falhaDeTransporte: true };
  } finally {
    clearTimeout(limite);
  }
}

/** O envelope comum: emitente + certificado. Nunca inclui senha em log. */
export function envelopeDoSidecar(ctx: ContextoDoSidecar): Record<string, unknown> {
  return {
    config: {
      ambiente: ctx.ambiente,
      cnpj: ctx.cnpj,
      razao: ctx.razao,
      ie: ctx.ie,
      uf: ctx.uf,
    },
    certificado_arquivo: ctx.caminhoDoCertificado ?? ctx.certificadoPath,
    certificado_senha: ctx.senhaCertificado,
  };
}
