import { createHash } from "node:crypto";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { ipDoCliente } from "@/lib/http/ip-do-cliente";

/**
 * LIMITE DOS GETs PÚBLICOS DA EXPEDIÇÃO (SEG-1401-01).
 *
 * `/public/tracking/:numero` e `/public/inspection/:token` consultam o banco a
 * cada tentativa. Sem limite, um anônimo enumera números e força tokens sem
 * teto. O balde só por IP não basta: `X-Forwarded-For` é forjável e rotativo
 * (ver `lib/http/ip-do-cliente.ts`), então quem ataca troca de balde a cada
 * requisição. A defesa tem três camadas:
 *
 *  1. global (5000/min) — muda a ordem de grandeza contra botnet e não depende
 *     de nenhum header;
 *  2. por credencial (60/min) — hash SHA-256 do número (tracking) ou do token
 *     (inspeção); trocar o IP não zera esse contador;
 *  3. por IP + rota (120/min) — isolado por `ipDoCliente`; sem IP não cria
 *     balde compartilhado `"local"` (o global continua valendo).
 *
 * O `proxy.ts` chama este módulo para a inspeção pública (`inspection_get`)
 * antes de renderizar a página. O GET do tracking tem o rate em ponto único
 * no próprio handler (`consumirLimitePublico(..., "tracking_get", ...)` em
 * `lib/expedicao-bff/publico.ts`, mesmos buckets `exp:publico:get:*` — B-01);
 * POSTs (`verify`/`resposta`) têm o limitador próprio no mesmo módulo.
 * Nenhuma chave/log leva o número/token cru.
 */
export const JANELA_PUBLICA_GET_SEG = 60;
export const GLOBAL_PUBLICO_GET_POR_MINUTO = 5_000;
export const CREDENCIAL_PUBLICA_GET_POR_MINUTO = 60;
export const IP_PUBLICO_GET_POR_MINUTO = 120;

export type RotaPublicaGet = "tracking_get" | "inspection_get";

function hashCurto(valor: string): string {
  return createHash("sha256").update(valor, "utf8").digest("hex").slice(0, 24);
}

function segundosAteVirarJanela(): number {
  return Math.max(1, JANELA_PUBLICA_GET_SEG - (Math.floor(Date.now() / 1000) % JANELA_PUBLICA_GET_SEG));
}

/**
 * `null` = passa; número = segundos de `Retry-After`.
 */
export async function limitarPublicoGet(
  headers: Headers,
  entrada: { rota: RotaPublicaGet; credencial: string },
): Promise<number | null> {
  const global = await checkRateLimit(
    "exp:publico:get:global",
    GLOBAL_PUBLICO_GET_POR_MINUTO,
    JANELA_PUBLICA_GET_SEG,
  );
  if (!global.allowed) return segundosAteVirarJanela();

  const credencial = entrada.credencial.trim();
  if (credencial.length > 0) {
    const porCredencial = await checkRateLimit(
      `exp:publico:get:${entrada.rota}:cred:${hashCurto(credencial)}`,
      CREDENCIAL_PUBLICA_GET_POR_MINUTO,
      JANELA_PUBLICA_GET_SEG,
    );
    if (!porCredencial.allowed) return segundosAteVirarJanela();
  }

  const ip = ipDoCliente(headers);
  if (ip) {
    const porIp = await checkRateLimit(
      `exp:publico:get:${entrada.rota}:ip:${hashCurto(ip)}`,
      IP_PUBLICO_GET_POR_MINUTO,
      JANELA_PUBLICA_GET_SEG,
    );
    if (!porIp.allowed) return segundosAteVirarJanela();
  }

  return null;
}
