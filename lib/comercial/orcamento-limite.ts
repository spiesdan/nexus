import { createHash } from "node:crypto";

import { checkRateLimit, peekRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { ipDoCliente } from "@/lib/http/ip-do-cliente";

/**
 * LIMITE DO LINK PÚBLICO — IP + global + tentativas inválidas.
 *
 * A página é barata; o PDF renderiza. O parecer da Segurança pediu 30/min na
 * página, 10/min no PDF, 10 inválidos/10 min → 15 min de bloqueio e 5.000/min
 * global. O limite global é o que muda a ordem de grandeza contra botnet; o
 * por IP sozinho é contornável por header forjado.
 *
 * O IP vem de `ipDoCliente` (primeiro salto do XFF / x-real-ip), a régua do
 * repo. Ele NÃO é prova de origem — serve para isolar balde, como o próprio
 * helper documenta. Sem IP, o limite por IP não entra (não cria balde global
 * compartilhado); o global continua.
 *
 * Nenhum log leva o código/URL.
 */
const JANELA_MINUTO = 60;
const JANELA_INVALIDO = 600;
const BLOQUEIO_INVALIDO = 900;
const GLOBAL_POR_MINUTO = 5_000;

function chaveIp(headers: Headers): string | null {
  const ip = ipDoCliente(headers);
  if (!ip) return null;
  return createHash("sha256").update(ip).digest("hex").slice(0, 24);
}

/** `null` = passa; número = segundos de `Retry-After`. */
export async function limitarOrcamentoPublico(
  headers: Headers,
  tipo: "pagina" | "pdf",
): Promise<number | null> {
  const global = await checkRateLimit("orq:publico:global", GLOBAL_POR_MINUTO, JANELA_MINUTO);
  if (!global.allowed) return JANELA_MINUTO;

  const ip = chaveIp(headers);
  if (!ip) return null;

  const bloqueado = await peekRateLimit(`orq:publico:bloqueio:${ip}`, BLOQUEIO_INVALIDO);
  if (bloqueado > 0) return BLOQUEIO_INVALIDO;

  const limite = tipo === "pdf" ? 10 : 30;
  const porIp = await checkRateLimit(`orq:publico:${tipo}:${ip}`, limite, JANELA_MINUTO);
  return porIp.allowed ? null : JANELA_MINUTO;
}

/**
 * Conta tentativa inválida do caminho público. A 11ª em 10 min cria o bloqueio
 * de 15 min; as requisições seguintes já chegam barradas no proxy.
 */
export async function registrarCodigoInvalido(headers: Headers): Promise<void> {
  const ip = chaveIp(headers);
  if (!ip) return;
  const tentativas = await checkRateLimit(
    `orq:publico:invalido:${ip}`,
    10,
    JANELA_INVALIDO,
  );
  if (!tentativas.allowed) {
    await checkRateLimit(`orq:publico:bloqueio:${ip}`, 1, BLOQUEIO_INVALIDO);
  }
}
