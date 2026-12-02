/**
 * Per-tenant rate limit for agent dispatch (S-13.07).
 *
 * Fixed-window counter on Upstash Redis: `ai-runs:<org>:<window-start>` with
 * INCR + EXPIRE. Sub-minute granularity is good enough for the 60/min default
 * and avoids pulling in `@upstash/ratelimit` (no new deps for this wave).
 *
 * In-memory fallback mirrors `lib/ai/rag/debounce.ts` — loud warn so operators
 * notice when Redis is misconfigured and the limit is effectively per-instance.
 */

import { Redis } from "@upstash/redis";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";

let _redis: Redis | null = null;

/**
 * ESTADO DO FALLBACK, DECLARADO — não silencioso.
 *
 * O contador em memória é por PROCESSO: com duas réplicas, o teto efetivo dobra;
 * com Redis configurado e inalcançável, o produto continua aceitando login com
 * um limite que o operador acredita ser compartilhado. O `warn` antigo saía uma
 * vez e sumia no log — quem não estava lendo naquele segundo nunca soube.
 *
 * Aqui a transição vira estado consultável (`rateLimitBackend`) e vai para a
 * superfície de saúde: em produção, o healthcheck responde 503 enquanto o
 * limitador estiver em memória (ver `app/api/v1/health/route.ts`). O app NÃO
 * derruba no boot por Redis fora do ar — uma queda transitória do Redis viraria
 * indisponibilidade total do CRM, pior que o modo degradado. Falha alto é o
 * healthcheck, não o crash.
 */
let _fallbackAtivo = false;
let _fallbackMotivo: string | null = null;
let _fallbackDesde: string | null = null;

export interface SaudeDoRateLimit {
  backend: "redis" | "memoria";
  motivo: string | null;
  desde: string | null;
}

export function rateLimitBackend(): SaudeDoRateLimit {
  return {
    backend: _fallbackAtivo ? "memoria" : "redis",
    motivo: _fallbackMotivo,
    desde: _fallbackDesde,
  };
}

/**
 * Em produção, "o limitador está em memória" é `down`; em dev/teste é
 * `degraded` — `pnpm dev` sem Redis precisa continuar subindo (é o ambiente).
 * O healthcheck em produção já responde 503 com `down`.
 */
export function statusDeSaudeDoRateLimit(
  redisRespondeu: boolean,
  ambiente: string | undefined = process.env.NODE_ENV,
): "ok" | "degraded" | "down" {
  if (redisRespondeu) return "ok";
  return ambiente === "production" ? "down" : "degraded";
}

function declararFallback(motivo: string): void {
  if (_fallbackAtivo) return; // uma vez por transição, não por requisição
  _fallbackAtivo = true;
  _fallbackMotivo = motivo;
  _fallbackDesde = new Date().toISOString();
  const log = process.env.NODE_ENV === "production" ? logger.error : logger.warn;
  log("[ai-dispatcher.rate-limit] FALLBACK EM MEMÓRIA — limite por processo, não compartilhado", {
    motivo,
    desde: _fallbackDesde,
    consequencia:
      "com mais de uma réplica o teto efetivo multiplica; em produção o healthcheck acusa 503",
  });
}

function declararRedisDeVolta(): void {
  if (!_fallbackAtivo) return;
  _fallbackAtivo = false;
  _fallbackMotivo = null;
  _fallbackDesde = null;
  logger.info("[ai-dispatcher.rate-limit] Redis voltou — limite compartilhado de novo");
}

function getRedis(): Redis | null {
  if (_redis) return _redis;
  const url = env.UPSTASH_REDIS_REST_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) {
    declararFallback("nao_configurado");
    return null;
  }
  // `retry: false`: com Redis inalcançável (URL errada, rede caída), o default
  // do SDK re-tenta com backoff e cada chamada passa a custar SEGUNDOS. Como
  // já existe fallback em memória logo abaixo, retentar aqui só transfere a
  // indisponibilidade do Redis para a latência do login. Falhe rápido e caia
  // para a memória. Medido: com URL morta, duas chamadas somavam ~8s numa
  // requisição de recuperação de senha, estourando o timeout da tela.
  //
  // O construtor do SDK valida a URL e LANÇA (`UrlError`) quando o `.env` traz
  // um host sem esquema — exatamente o erro de instalação catalogado. Deixar o
  // throw escapar derrubava a rota inteira: a sonda de saúde do rate limit
  // (`/api/v1/health`) respondia 500 em vez de dizer "memória". Configuração
  // errada de Redis não pode ser capaz de derrubar o healthcheck; ela é mais
  // um motivo para o fallback declarado.
  try {
    _redis = new Redis({ url, token, retry: false });
  } catch (err) {
    declararFallback(err instanceof Error ? err.message : String(err));
    return null;
  }
  return _redis;
}

interface MemBucket {
  count: number;
  expiresAt: number;
}
const _memBuckets = new Map<string, MemBucket>();

/**
 * VARREDURA DAS JANELAS VENCIDAS — sem ela o mapa cresce para sempre.
 *
 * A chave embute a janela (`<bucket>:<windowStart>`), então uma chave nunca volta a
 * ser consultada depois de expirar: `windowStart` avança e a próxima chamada usa
 * outra chave. O `set` só sobrescrevia a MESMA chave, e nada apagava as anteriores —
 * o processo acumulava uma entrada por bucket por janela, indefinidamente.
 *
 * E o caminho em memória não é hipótese remota — mas a razão NÃO é a que este
 * comentário afirmava. A versão anterior dizia que as duas variáveis do Upstash são
 * "opcionais no kit self-host, então sem elas este é o caminho normal": falso, e
 * medido — `lib/env.ts:83-84` as declara `required()`, o app não sobe sem elas, e o
 * `.env.hostgator.example` as entrega apontando para o contêiner `srh`.
 *
 * O que de fato leva para cá é Redis INALCANÇÁVEL com a variável presente: contêiner
 * `srh` parado, rede caída, URL errada. O `catch` abaixo trata exatamente isso, e é o
 * estado normal da suíte de e2e — 120 quedas num único job, todas por `fetch failed`.
 * Num processo de longa duração, cada janela dessas deixava uma chave para trás: com
 * `webhook_in:<token>` (janela de 60s) são 1.440 por dia por token, nenhuma relida.
 *
 * Oportunista, e não um timer: um `setInterval` num módulo de request handler segura
 * o processo vivo e roda em todo runtime que importar o arquivo, inclusive edge. Aqui
 * o custo é O(n) uma vez a cada `VARRE_A_CADA` chamadas, e o resto entre passagens é
 * limitado por esse mesmo número.
 */
const VARRE_A_CADA = 128;
let _chamadasDesdeAVarredura = 0;

function varrerVencidas(agora: number): void {
  for (const [chave, balde] of _memBuckets) {
    if (balde.expiresAt <= agora) _memBuckets.delete(chave);
  }
}

function memIncrement(key: string, windowSec: number): number {
  const now = Date.now();
  if (++_chamadasDesdeAVarredura >= VARRE_A_CADA) {
    _chamadasDesdeAVarredura = 0;
    varrerVencidas(now);
  }
  const existing = _memBuckets.get(key);
  if (!existing || existing.expiresAt <= now) {
    _memBuckets.set(key, { count: 1, expiresAt: now + windowSec * 1000 });
    return 1;
  }
  existing.count += 1;
  return existing.count;
}

/** Só para teste: quantas chaves o contador em memória guarda NESTE instante. */
export function __chavesEmMemoriaParaTeste(): number {
  return _memBuckets.size;
}

export interface RateLimitResult {
  allowed: boolean;
  count: number;
  limit: number;
  window_sec: number;
}

/**
 * Increments the per-tenant counter for the current window and returns whether
 * the call is below the limit. Counter expires automatically — no cleanup
 * needed beyond Redis TTL.
 */
export async function checkRateLimit(
  bucket: string,
  limit: number,
  windowSec: number,
): Promise<RateLimitResult> {
  const windowStart = Math.floor(Date.now() / (windowSec * 1000));
  const key = `${bucket}:${windowStart}`;

  const redis = getRedis();
  let count: number;
  if (!redis) {
    count = memIncrement(key, windowSec);
  } else {
    try {
      count = await redis.incr(key);
      if (count === 1) {
        await redis.expire(key, windowSec);
      }
      declararRedisDeVolta();
    } catch (err) {
      declararFallback(err instanceof Error ? err.message : String(err));
      logger.warn("[ai-dispatcher.rate-limit] redis incr falhou; usando memória", {
        error: err instanceof Error ? err.message : String(err),
        bucket,
      });
      count = memIncrement(key, windowSec);
    }
  }

  return {
    allowed: count <= limit,
    count,
    limit,
    window_sec: windowSec,
  };
}

/**
 * Lê o contador SEM incrementar (issue #64).
 *
 * Existe porque bloqueio por tentativa-que-falhou precisa de duas operações
 * distintas: *consultar* antes de chamar o provedor (senão o ataque nunca é
 * barrado antes de acontecer) e *incrementar* só quando a tentativa falha
 * (senão login bem-sucedido consome o orçamento e tranca quem acertou a senha).
 */
export async function peekRateLimit(bucket: string, windowSec: number): Promise<number> {
  const windowStart = Math.floor(Date.now() / (windowSec * 1000));
  const key = `${bucket}:${windowStart}`;

  const emMemoria = (): number => {
    const existing = _memBuckets.get(key);
    return !existing || existing.expiresAt <= Date.now() ? 0 : existing.count;
  };

  const redis = getRedis();
  if (!redis) return emMemoria();
  try {
    const value = await redis.get<number | string>(key);
    const noRedis = value == null ? 0 : Number(value);
    // O MAIOR DOS DOIS, e não o do Redis — issue #185.
    //
    // As duas trilhas precisam concordar sobre ONDE o contador mora, e não
    // concordavam: `checkRateLimit` cai para a memória quando a ESCRITA falha,
    // enquanto esta leitura só caía no `catch` se ela PRÓPRIA lançasse. Existe um
    // estado em que o Redis **recusa escrita e atende leitura** — MISCONF por
    // falha de persistência (disco cheio, permissão do `/data`, cota estourada),
    // que é o caso relatado no Docker Desktop do Windows. Aí o `incr` cai para a
    // memória, o `get` volta 200 com a chave ausente, e este peek devolvia 0 com
    // o contador real vivo na memória.
    //
    // O que morria com isso é o teto por CONTA de `lib/auth/rate-limit.ts` — o
    // único que barra força bruta distribuída por muitos IPs, e que o comentário
    // de lá declara "NÃO configurável" justamente por isso. Medido contra a pilha
    // real (@upstash/redis -> serverless-redis-http -> redis:7-alpine com o
    // `/data` sem permissão), 10 senhas erradas seguidas na MESMA conta, teto 5:
    //   MISCONF  -> [false x10]                       nunca bloqueou
    //   saudável -> [false x5, true x5]               bloqueou na 6ª
    // Duas fotos, uma variável trocada.
    //
    // Note que "Redis totalmente fora" NÃO tinha o buraco: aí as duas trilhas
    // caem juntas para a memória e o teto sobrevive por processo. O estado
    // perigoso é o PARCIAL — e é o que falha aberto se a leitura confiar só no
    // Redis. Aqui a política é falhar FECHADO: contar o maior, nunca o menor.
    //
    // O CASO QUE ISTO CUSTA, para a escolha ficar consciente: Redis que cai e
    // VOLTA dentro da mesma janela. Se 5 falhas do usuário X foram registradas
    // na memória enquanto o Redis estava fora, o contador compartilhado dele
    // segue em 0 quando volta — e o `max` mantém a conta trancada pelo resto da
    // janela (300s no login), mesmo com a senha certa. É deliberado e é o lado
    // certo de errar: as 5 falhas contadas foram falhas REAIS, o teto por conta
    // é o único que barra força bruta distribuída por muitos IPs, e o balde em
    // memória expira junto com a janela — o bloqueio tem fim, o vazamento não
    // teria. Com o Redis saudável nada disso ocorre: `checkRateLimit` só escreve
    // em `_memBuckets` no ramo de fallback, então `emMemoria()` devolve 0 e o
    // `max` é no-op.
    return Math.max(noRedis, emMemoria());
  } catch (err) {
    declararFallback(err instanceof Error ? err.message : String(err));
    return emMemoria();
  }
}

/**
 * COOLDOWN ANCORADO — para bloqueio que começa na tentativa, não no calendário.
 *
 * `checkRateLimit` é janela FIXA: a chave embute `floor(now / janela)` e o
 * contador morre na virada. Isso serve para teto de tráfego (30/min), mas NÃO
 * para "N falhas → bloqueio de 15 min": medido no link público, 11 inválidos a
 * 1 s do fim da janela viravam 1 s depois `null`, e 10 no fim de uma janela
 * mais 10 no início da seguinte somavam 20 sem bloquear nada.
 *
 * Aqui a chave NÃO carrega `windowStart`. O contador de tentativas nasce na
 * primeira e expira `janelaSec` depois dela; o bloqueio é uma chave própria com
 * TTL armado no momento em que o teto é atingido — morre por tempo, não por
 * calendário.
 *
 * Aditivo de propósito: `checkRateLimit` segue intocado, porque webhook,
 * dispatcher e autenticação dependem da semântica de janela fixa deles.
 */
export interface CooldownConfig {
  /** Chave do contador de tentativas (sem `windowStart`). */
  bucket: string;
  /** Chave do bloqueio; separada para o TTL não acompanhar o contador. */
  bloqueio: string;
  /** Tentativas que ainda passam antes do bloqueio. */
  limite: number;
  /** Vida do contador de tentativas, em segundos, contada da primeira. */
  janelaSec: number;
  /** Duração do bloqueio, em segundos, contada do último inválido. */
  bloqueioSec: number;
}

export interface CooldownResult {
  /** `true` quando ESTA tentativa atingiu o teto e armou o bloqueio. */
  bloqueado: boolean;
  tentativas: number;
  restanteSec: number;
}

/** Segundos restantes de um bloqueio. `0` = livre. */
export async function cooldownRestanteSec(chave: string): Promise<number> {
  const emMemoria = (): number => {
    const balde = _memBuckets.get(chave);
    if (!balde || balde.expiresAt <= Date.now()) return 0;
    return Math.ceil((balde.expiresAt - Date.now()) / 1000);
  };

  const redis = getRedis();
  if (!redis) return emMemoria();
  try {
    // `ttl` devolve -2 (chave ausente) e -1 (sem TTL); os dois são "livre".
    const ttl = await redis.ttl(chave);
    const doRedis = typeof ttl === "number" && ttl > 0 ? ttl : 0;
    // Mesmo motivo do `peekRateLimit`: escrita que caiu para a memória com o
    // Redis atendendo leitura. Num bloqueio de segurança, errar para o lado de
    // manter bloqueado é o único lado aceitável.
    return Math.max(doRedis, emMemoria());
  } catch (err) {
    declararFallback(err instanceof Error ? err.message : String(err));
    return emMemoria();
  }
}

/** Conta a tentativa e, ao atingir o teto, arma o bloqueio a partir de agora. */
export async function registrarTentativaCooldown(cfg: CooldownConfig): Promise<CooldownResult> {
  const tentativas = await contarAncorado(cfg.bucket, cfg.janelaSec);
  if (tentativas >= cfg.limite) {
    await armarBloqueio(cfg.bloqueio, cfg.bloqueioSec);
    return { bloqueado: true, tentativas, restanteSec: cfg.bloqueioSec };
  }
  return { bloqueado: false, tentativas, restanteSec: 0 };
}

async function contarAncorado(bucket: string, ttlSec: number): Promise<number> {
  const redis = getRedis();
  if (!redis) return memIncrement(bucket, ttlSec);
  try {
    const count = await redis.incr(bucket);
    // `expire` só na criação: o contador morre `ttlSec` depois da PRIMEIRA
    // tentativa. Renovar a cada INCR transformaria a janela em "10 min sem
    // atividade", que é outro limite (e deixaria a varredura sem fim).
    if (count === 1) await redis.expire(bucket, ttlSec);
    declararRedisDeVolta();
    return count;
  } catch (err) {
    declararFallback(err instanceof Error ? err.message : String(err));
    logger.warn("[ai-dispatcher.rate-limit] redis incr falhou; usando memória", {
      error: err instanceof Error ? err.message : String(err),
      bucket,
    });
    return memIncrement(bucket, ttlSec);
  }
}

/**
 * Arma (ou REarma) o bloqueio, sempre com o TTL contado de agora. Diferente de
 * `memIncrement`, que preserva o `expiresAt` da primeira escrita — aqui rearmar
 * é justamente o comportamento desejado: o cooldown corre do último inválido.
 */
function memArmar(chave: string, ttlSec: number): void {
  _memBuckets.set(chave, { count: 1, expiresAt: Date.now() + ttlSec * 1000 });
}

async function armarBloqueio(chave: string, ttlSec: number): Promise<void> {
  const redis = getRedis();
  if (!redis) {
    memArmar(chave, ttlSec);
    return;
  }
  try {
    // `EX` no SET, não INCR+EXPIRE: rearmar o bloqueio precisa REINICIAR o TTL
    // do último inválido. Com INCR o valor subiria e o TTL antigo ficaria.
    await redis.set(chave, 1, { ex: ttlSec });
    declararRedisDeVolta();
  } catch (err) {
    declararFallback(err instanceof Error ? err.message : String(err));
    logger.warn("[ai-dispatcher.rate-limit] redis set falhou; usando memória", {
      error: err instanceof Error ? err.message : String(err),
      bucket: chave,
    });
    memArmar(chave, ttlSec);
  }
}
