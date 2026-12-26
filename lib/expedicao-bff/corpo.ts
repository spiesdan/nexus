/**
 * Leitura de corpo HTTP com teto rígido (P1, F-1): precheck de
 * `Content-Length` e leitura por stream com cancelamento ao exceder o limite,
 * devolvendo os BYTES BRUTOS (Buffer) para HMAC/hash sem round-trip UTF-8.
 */
export type ResultadoCorpo =
  | { ok: true; bytes: Buffer }
  | { ok: false; motivo: "muito_grande" | "leitura_falhou" };

export async function lerCorpoComTeto(
  req: Pick<Request, "headers" | "body">,
  limiteBytes: number,
): Promise<ResultadoCorpo> {
  const limite = Math.max(0, Math.floor(limiteBytes));
  const declarado = req.headers.get("content-length");
  if (declarado !== null) {
    const texto = declarado.trim();
    if (/^\d+$/.test(texto)) {
      const tamanho = Number(texto);
      if (Number.isFinite(tamanho) && tamanho > limite) return { ok: false, motivo: "muito_grande" };
    }
  }
  if (!req.body) return { ok: true, bytes: Buffer.alloc(0) };

  const reader = req.body.getReader();
  const partes: Buffer[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > limite) {
        try {
          await reader.cancel();
        } catch {
          // cancelar é melhor-esforço; o 413 já venceu.
        }
        return { ok: false, motivo: "muito_grande" };
      }
      partes.push(Buffer.from(value));
    }
  } catch {
    try {
      await reader.cancel();
    } catch {
      // idem
    }
    return { ok: false, motivo: "leitura_falhou" };
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // lock já liberado/cancelado
    }
  }
  return { ok: true, bytes: Buffer.concat(partes, total) };
}
