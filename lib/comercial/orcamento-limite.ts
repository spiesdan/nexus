import { createHash } from "node:crypto";

import {
  checkRateLimit,
  cooldownRestanteSec,
  registrarTentativaCooldown,
} from "@/lib/ai/dispatcher/rate-limit";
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
 * ═══ POR QUE O BALDE DE INVÁLIDOS NÃO USA `checkRateLimit` ═══
 *
 * Janela fixa embute `floor(now/600)` na chave: o contador zera na virada do
 * calendário, não no último inválido. Medido no head anterior — 11 inválidos a
 * 1 s do fim da janela respondiam `null` 1 s depois, 10 no fim de uma janela
 * mais 10 no início da seguinte davam 20 sem bloqueio, e um bloqueio "de 15
 * min" armado a 1 s do fim valia 1 s. O declarado era 10/10 min → 15 min; o
 * medido era calendário.
 *
 * Aqui o contador de inválidos tem chave SEM `windowStart` (TTL de 600 s contado
 * da primeira tentativa) e o bloqueio é um `SET ... EX 900` próprio, rearmado a
 * cada inválido que ainda chega — logo, ele morre 900 s depois do último. O
 * `checkRateLimit` compartilhado segue intocado: página/PDF e o global continuam
 * em janela fixa, e webhook/dispatcher/autenticação não mudam de semântica.
 *
 * Nenhum log leva o código/URL.
 */
const JANELA_MINUTO = 60;
const JANELA_INVALIDO = 600;
const BLOQUEIO_INVALIDO = 900;
const LIMITE_INVALIDO = 10;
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

  const restante = await cooldownRestanteSec(`orq:publico:bloqueio:${ip}`);
  if (restante > 0) return restante;

  const limite = tipo === "pdf" ? 10 : 30;
  const porIp = await checkRateLimit(`orq:publico:${tipo}:${ip}`, limite, JANELA_MINUTO);
  return porIp.allowed ? null : JANELA_MINUTO;
}

/**
 * Conta tentativa inválida do caminho público. A 10ª em até 10 min arma o
 * bloqueio de 15 min; a requisição seguinte já chega barrada no proxy.
 */
export async function registrarCodigoInvalido(headers: Headers): Promise<void> {
  const ip = chaveIp(headers);
  if (!ip) return;
  await registrarTentativaCooldown({
    bucket: `orq:publico:invalido:${ip}`,
    bloqueio: `orq:publico:bloqueio:${ip}`,
    limite: LIMITE_INVALIDO,
    janelaSec: JANELA_INVALIDO,
    bloqueioSec: BLOQUEIO_INVALIDO,
  });
}
