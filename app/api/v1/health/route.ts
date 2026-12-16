/**
 * GET /api/v1/health — Supabase, Redis e WAHA respondem?
 *
 * ─── Por que cada check diz a CAUSA, e não só "down" ─────────────────────────
 * A versão anterior devolvia `error: "fetch failed"` — a mensagem que o `fetch`
 * dá para causas opostas. Com ela, produção passou semanas indistinguível entre
 * "o endereço configurado não existe" e "o serviço caiu", e a leitura que
 * prevaleceu foi a segunda: o dono reiniciava, toda vez, um container que nunca
 * havia caído (medido: `restarts=0`). Um diagnóstico que não separa configuração
 * de disponibilidade manda metade das pessoas para o lugar errado — e sempre a
 * mesma metade, porque "o serviço caiu" é a hipótese que não acusa quem
 * configurou.
 *
 * `reason` é a classificação (ver `lib/net/alcance`), e é o que basta para saber
 * ONDE mexer.
 *
 * ─── Por que o ENDEREÇO só sai autenticado ───────────────────────────────────
 * Esta rota é pública — é o que permite um monitor externo bater nela. O endereço
 * do Redis e do WAHA é superfície de ataque: publicá-lo entrega a quem varre a
 * internet o alvo exato de dois serviços que falam com o WhatsApp do cliente.
 * Então `target` só sai com `?verbose=1` mais o mesmo segredo interno dos crons:
 * quem opera o sistema vê para onde ele tentou ir; quem só passa na frente, não.
 */
import { timingSafeEqual } from "node:crypto";
import { type NextRequest } from "next/server";
import { ok } from "@/lib/api/wrappers";

import { saudeDoPepperDoOrcamento } from "@/lib/comercial/pepper";
import { segredoInternoCurto } from "@/lib/comercial/pepper-config";
import {
  checkRateLimit,
  rateLimitBackend,
  statusDeSaudeDoRateLimit,
} from "@/lib/ai/dispatcher/rate-limit";
import { env } from "@/lib/env";
import { alvoDe, classificarFalhaDeAlcance, type FalhaDeAlcance } from "@/lib/net/alcance";
import { avaliarImportacaoParada, RUNS_LIDAS_NO_HEALTH } from "@/lib/mercos/importacao-parada";
import { estadoDaPausaDoMercos, mercosPausado } from "@/lib/mercos/pausa";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type CheckStatus = "ok" | "degraded" | "down";

/** Por que o check não passou. `credencial_recusada` é o 401/403 — chegamos lá, e fomos barrados. */
type MotivoDeFalha =
  | FalhaDeAlcance
  | "credencial_recusada"
  | "resposta_inesperada"
  | "nao_configurado"
  | "fallback_em_memoria"
  | "segredo_curto"
  | "conta_bloqueada";

type Check = {
  status: CheckStatus;
  latency_ms: number;
  error?: string;
  reason?: MotivoDeFalha;
  /** Protocolo + host + porta que tentamos. Só com `?verbose=1` autenticado. */
  target?: string;
  /** Onde o contador de rate limit está AGORA: Redis compartilhado ou memória do processo. */
  backend?: "redis" | "memoria";
  /** Origem do pepper do link curto; o valor nunca sai. */
  origem?: "env" | "derived" | "invalid";
  /** 8 hex de HMAC(pepper, "fingerprint") — para comparar app e worker. */
  fingerprint?: string;
  /** Pausa oficial do Mercos (decisão do dono): estado nomeado, sem degradar. */
  pausado?: boolean;
  estado?: string;
  motivo?: string;
};

const TIMEOUT_MS = 3_000;

async function withTimeout<T>(p: Promise<T>, ms = TIMEOUT_MS): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`timeout after ${ms}ms`)), ms)),
  ]);
}

/** Chegamos ao serviço, ele respondeu, e a resposta não serve. */
function motivoDoStatusHttp(status: number): MotivoDeFalha {
  return status === 401 || status === 403 ? "credencial_recusada" : "resposta_inesperada";
}

async function checkSupabase(): Promise<Check> {
  const t0 = Date.now();
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  try {
    // Ping leve via REST com anon key — não precisa de service_role pra health check.
    // Se chegar 200/401/empty body, conexão e API key estão OK.
    const key = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const res = await withTimeout(
      fetch(`${url}/rest/v1/organizations?select=id&limit=1`, {
        headers: { apikey: key, Authorization: `Bearer ${key}` },
        cache: "no-store",
      }),
    );
    // 200 (lista vazia por RLS) ou 401/403 (auth ok mas RLS bloqueia anon) → conexão OK
    if (res.status === 200 || res.status === 401 || res.status === 403) {
      return { status: "ok", latency_ms: Date.now() - t0, target: alvoDe(url) };
    }
    return {
      status: "down",
      latency_ms: Date.now() - t0,
      error: `http_${res.status}`,
      reason: motivoDoStatusHttp(res.status),
      target: alvoDe(url),
    };
  } catch (e) {
    return {
      status: "down",
      latency_ms: Date.now() - t0,
      error: e instanceof Error ? e.message : String(e),
      reason: classificarFalhaDeAlcance(e),
      target: alvoDe(url),
    };
  }
}

async function checkRedis(): Promise<Check> {
  const t0 = Date.now();
  const url = env.UPSTASH_REDIS_REST_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) {
    return {
      status: "degraded",
      latency_ms: 0,
      error: "not_configured",
      reason: "nao_configurado",
    };
  }
  try {
    // Protocolo REST do Upstash (compatível com serverless-redis-http): comando no
    // corpo via POST na raiz. NÃO existe GET /ping — daria 404 no SRH self-host.
    const res = await withTimeout(
      fetch(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(["PING"]),
        cache: "no-store",
      }),
    );
    if (!res.ok) {
      return {
        status: "down",
        latency_ms: Date.now() - t0,
        error: `http_${res.status}`,
        reason: motivoDoStatusHttp(res.status),
        target: alvoDe(url),
      };
    }
    return { status: "ok", latency_ms: Date.now() - t0, target: alvoDe(url) };
  } catch (e) {
    return {
      status: "down",
      latency_ms: Date.now() - t0,
      error: e instanceof Error ? e.message : String(e),
      reason: classificarFalhaDeAlcance(e),
      target: alvoDe(url),
    };
  }
}

/**
 * O RATE LIMIT É UM CHECK PRÓPRIO — não um sinônimo de "Redis respondeu".
 *
 * `redis: ok` prova PING. Não prova o `INCR` que o limitador usa, e não prova que
 * o módulo está de fato no caminho compartilhado: existe estado parcial conhecido
 * (MISCONF recusa escrita e atende leitura) em que o PING passa e o contador cai
 * para a memória — o mesmo estado que já derrubou o teto por conta (issue #185).
 *
 * Por isso a sonda chama `checkRateLimit`, o MESMO caminho do produto, e lê o
 * estado que ele declarou. Em produção, memória = `down` (health 503); em dev,
 * `degraded` (200) — `pnpm dev` sem Redis precisa subir.
 */
async function checkRateLimitSaude(): Promise<Check> {
  const t0 = Date.now();
  // Teto absurdo de propósito: a sonda não pode ser barrada por ela mesma.
  await checkRateLimit("health:rate-limit-probe", 1_000_000, 60);
  const saude = rateLimitBackend();
  const status = statusDeSaudeDoRateLimit(saude.backend === "redis");
  if (status === "ok") {
    return { status, latency_ms: Date.now() - t0, backend: "redis" };
  }
  return {
    status,
    latency_ms: Date.now() - t0,
    backend: "memoria",
    reason: "fallback_em_memoria",
    error: saude.motivo ?? "redis_indisponivel",
  };
}

async function checkWaha(): Promise<Check> {
  const t0 = Date.now();
  const base = env.WAHA_API_BASE_URL;
  if (!base) {
    return {
      status: "degraded",
      latency_ms: 0,
      error: "not_configured",
      reason: "nao_configurado",
    };
  }
  try {
    // /api/sessions valida conectividade E autenticação num tiro só. O WAHA Core não
    // expõe /api/health (daria 404 mesmo autenticado).
    const res = await withTimeout(
      fetch(`${base.replace(/\/$/, "")}/api/sessions`, {
        headers: env.WAHA_API_KEY ? { "X-Api-Key": env.WAHA_API_KEY } : {},
        cache: "no-store",
      }),
    );
    if (!res.ok) {
      return {
        status: "down",
        latency_ms: Date.now() - t0,
        error: `http_${res.status}`,
        reason: motivoDoStatusHttp(res.status),
        target: alvoDe(base),
      };
    }
    return { status: "ok", latency_ms: Date.now() - t0, target: alvoDe(base) };
  } catch (e) {
    return {
      status: "down",
      latency_ms: Date.now() - t0,
      error: e instanceof Error ? e.message : String(e),
      reason: classificarFalhaDeAlcance(e),
      target: alvoDe(base),
    };
  }
}

/**
 * O segredo interno dos crons também abre o modo verboso. Mesmo contrato de
 * `/api/v1/system/agent`: Bearer, comparação em tempo constante, e segredo vazio
 * nunca vira credencial válida.
 */
function segredoInternoConfere(req: NextRequest): boolean {
  const auth = req.headers.get("authorization") ?? "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice("Bearer ".length).trim() : "";
  const fornecido = bearer || (req.headers.get("x-cron-secret")?.trim() ?? "");
  if (!fornecido) return false;
  const aceitos = [env.INTERNAL_CRON_SECRET, env.INTERNAL_SECRET].filter(Boolean);
  return aceitos.some((esperado) => {
    const a = Buffer.from(fornecido);
    const b = Buffer.from(esperado);
    // timingSafeEqual LANÇA se os tamanhos diferirem.
    return a.length === b.length && timingSafeEqual(a, b);
  });
}

/**
 * Sem o segredo, o endereço não sai — nem pelo `target`, nem pelo `error`.
 *
 * O `target` sempre foi escondido de propósito: esta rota é PÚBLICA (o `GET` não
 * exige nada; o segredo interno só destrava o `?verbose=1`), e o cabeçalho deste
 * arquivo chama o endereço de WAHA e Redis do cliente de superfície de ataque.
 * Mas o `error` saía cru ao lado dele, e ele carrega o mesmo endereço numa das
 * formas mais comuns de configuração errada.
 *
 * Medido, com valores que passam pelo Zod de `lib/env.ts` — porque só
 * `NEXT_PUBLIC_SUPABASE_URL` é `.url()` (linha 69); `WAHA_API_BASE_URL` (140) e
 * `UPSTASH_REDIS_REST_URL` (155) são `required()` puro, sem validação de forma:
 *
 *   "redis-interno.hostgator-vps.com"
 *     -> e.message = "Failed to parse URL from redis-interno.hostgator-vps.com"
 *   `"https://redis-interno.hostgator-vps.com"`  (aspas sobrando no .env)
 *     -> e.message = "Failed to parse URL from \"https://redis-interno...\""
 *
 * Ou seja: exatamente os dois serviços cujo endereço a rota esconde por decisão
 * escrita, e exatamente a instalação self-host que erra o `.env` — o caso já
 * catalogado nesta casa como ".env sem aspas". O `error` publicava pela porta
 * que a redação do `target` fechou.
 *
 * Contra-exemplo medido, para o escopo ficar honesto: um endereço com esquema
 * válido e host inalcançável devolve `"fetch failed"`, e o host mora em
 * `e.cause`, que esta rota nunca devolveu. O vazamento é da forma MALFORMADA,
 * não de toda falha — e é por isso que a troca é de redação, não de remoção.
 *
 * O que NÃO se perde: `reason` (`classificarFalhaDeAlcance`) continua saindo
 * inteiro, então quem monitora de fora segue distinguindo dns, recusa, tempo
 * esgotado e credencial recusada. E quem tem o segredo continua vendo o texto
 * original, porque `verbose=1` não passa por aqui.
 */
function semAlvo(check: Check): Check {
  const { target: _oculto, error, ...resto } = check;
  return error === undefined ? resto : { ...resto, error: "erro_ao_consultar" };
}

/**
 * A IMPORTAÇÃO DO MERCOS ESTÁ PARADA?
 *
 * O silêncio de 05/12–08/12 saiu como "success 0 novos". Este check compara o
 * maior `numero_mercos` conhecido com o topo da lista que o coletor viu; com
 * 3 runs seguidas sem novos e pedido acima do corte, o health fica `degraded`
 * (HTTP 200) com o motivo. O caso legítimo de 0 novos (lista no topo) fica ok.
 */
async function checkImportacaoMercos(): Promise<Check> {
  const t0 = Date.now();
  if (mercosPausado()) {
    return { status: "ok", latency_ms: Date.now() - t0, ...estadoDaPausaDoMercos() };
  }
  try {
    const admin = createAdminClient();
    const { data: ultima } = await admin
      .from("mercos_import_runs")
      .select("organization_id")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!ultima) return { status: "ok", latency_ms: Date.now() - t0 };
    const org = (ultima as unknown as { organization_id: string }).organization_id;
    const { data, error } = await admin
      .from("mercos_import_runs")
      .select("tipo, status, orders_new, created_at, summary, errors")
      .eq("organization_id", org)
      // Só importação: a reconciliação das 21:00 tem 0 novos e summary vazio.
      .neq("tipo", "reconciliacao")
      .order("created_at", { ascending: false })
      // Janela folgada: o limiar conta runs CONCLUÍDAS, mas queued/running no
      // topo não podem empurrar a última concluída (ou um error) para fora.
      .limit(RUNS_LIDAS_NO_HEALTH);
    if (error) {
      return { status: "degraded", latency_ms: Date.now() - t0, error: "consulta da importação falhou" };
    }
    const avaliacao = avaliarImportacaoParada(
      (data ?? []) as unknown as {
        tipo: string;
        status: string;
        orders_new: number;
        created_at: string;
        summary: Record<string, unknown> | null;
        errors: unknown;
      }[],
      { agora: Date.now() },
    );
    return {
      status: avaliacao.parada ? "degraded" : "ok",
      latency_ms: Date.now() - t0,
      ...(avaliacao.parada ? { error: avaliacao.motivo ?? "importação parada" } : {}),
      ...(avaliacao.contaBloqueada ? { reason: "conta_bloqueada" as const } : {}),
    };
  } catch {
    return { status: "degraded", latency_ms: Date.now() - t0, error: "consulta da importação falhou" };
  }
}

export async function GET(req: NextRequest) {
  const [supabase, redis, rateLimit, waha, mercosImport] = await Promise.all([
    checkSupabase(),
    checkRedis(),
    checkRateLimitSaude(),
    checkWaha(),
    checkImportacaoMercos(),
  ]);

  const verboso = req.nextUrl.searchParams.get("verbose") === "1" && segredoInternoConfere(req);
  const filtrar = verboso ? (c: Check) => c : semAlvo;
  const pepper = saudeDoPepperDoOrcamento();
  const checks = {
    supabase: filtrar(supabase),
    redis: filtrar(redis),
    rate_limit: filtrar(rateLimit),
    waha: filtrar(waha),
    mercos_import: filtrar(mercosImport),
    // Independente do pepper: o MESMO segredo é HMAC do v1 e bearer interno.
    // Curto = down (HTTP 503); o valor nunca sai.
    internal_secret: filtrar({
      status: segredoInternoCurto() ? "down" : "ok",
      latency_ms: 0,
      ...(segredoInternoCurto() ? { reason: "segredo_curto" as const } : {}),
    }),
    orcamento_pepper: filtrar({
      // Diagnóstico, não segredo: origem + fingerprint. Derivado = degraded
      // (funciona, mas é ponte; HTTP 200); invalid = down (o valor curto não
      // entra em HMAC e o link público está em 503).
      status: pepper.origem === "env" ? "ok" : pepper.origem === "derived" ? "degraded" : "down",
      latency_ms: 0,
      origem: pepper.origem,
      fingerprint: pepper.fingerprint,
    }),
  };

  const anyDown = Object.values(checks).some((c) => c.status === "down");
  const anyDegraded = Object.values(checks).some((c) => c.status === "degraded");
  const status: "healthy" | "degraded" | "unhealthy" = anyDown
    ? "unhealthy"
    : anyDegraded
      ? "degraded"
      : "healthy";

  const httpStatus = status === "unhealthy" ? 503 : 200;

  return ok(
    {
      status,
      // APP_VERSION é injetada no build da imagem (ARG no Dockerfile) e vale
      // "1.2.3" numa release, ou o SHA curto fora de tag.
      //
      // Antes isto era `process.env.npm_package_version ?? "0.1.0"`, e a
      // variável só existe quando o processo nasce de um `npm`/`pnpm run`. O
      // CMD da imagem é `node server.js`: TODA instalação do mundo reportava
      // "0.1.0". Um campo que responde o valor errado com confiança é pior que
      // um campo ausente — ele desliga a pergunta em vez de deixá-la aberta.
      // Por isso o fallback agora é "desconhecido", e não um número plausível.
      version: process.env.APP_VERSION || "desconhecido",
      timestamp: new Date().toISOString(),
      checks,
    },
    { status: httpStatus },
  );
}
