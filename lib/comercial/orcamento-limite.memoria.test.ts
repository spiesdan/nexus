/**
 * O MESMO COOLDOWN NO FALLBACK EM MEMÓRIA.
 *
 * O caminho em memória é o de `pnpm dev` e o de Redis inalcançável — se ele
 * continuasse em janela fixa, o bloqueio de 15 min teria um comportamento em
 * desenvolvimento e outro em produção. Aqui o Redis falso sempre falha, então
 * tudo (contador, bloqueio e leitura de TTL) passa por `_memBuckets`.
 */
import type * as ModuloOrcamento from "./orcamento-limite";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@upstash/redis", () => ({
  Redis: class {
    incr = async () => {
      throw new Error("fetch failed");
    };
    expire = async () => {
      throw new Error("fetch failed");
    };
    set = async () => {
      throw new Error("fetch failed");
    };
    ttl = async () => {
      throw new Error("fetch failed");
    };
    get = async () => {
      throw new Error("fetch failed");
    };
  },
}));

vi.mock("@/lib/env", () => ({
  env: {
    UPSTASH_REDIS_REST_URL: "https://redis-de-teste.example",
    UPSTASH_REDIS_REST_TOKEN: "token-de-teste",
  },
}));

/** 2026-01-01T00:00:00Z é múltiplo de 600 s: fronteira de janela exata. */
const BASE = Date.parse("2026-01-01T00:00:00Z");
const FIM_DA_JANELA = BASE + 599_000;
const IP = "203.0.113.7";

let modulo: typeof ModuloOrcamento;

const headersDoIp = (ip: string) => new Headers({ "x-forwarded-for": ip });

async function invalidos(vezes: number, ip = IP): Promise<void> {
  for (let i = 0; i < vezes; i++) await modulo.registrarCodigoInvalido(headersDoIp(ip));
}

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.setSystemTime(new Date(BASE));
  modulo = await import("./orcamento-limite");
});

afterEach(() => {
  vi.useRealTimers();
});

describe("cooldown em memória", () => {
  it("10 no fim de uma janela + 1 depois da virada CONTINUA bloqueado", async () => {
    vi.setSystemTime(new Date(FIM_DA_JANELA));
    await invalidos(10);

    vi.advanceTimersByTime(2_000);
    await invalidos(1);

    await expect(modulo.limitarOrcamentoPublico(headersDoIp(IP), "pagina")).resolves.not.toBeNull();
  });

  it("899 s depois ainda bloqueia; 901 s libera", async () => {
    await invalidos(10);

    vi.advanceTimersByTime(899_000);
    const restante = await modulo.limitarOrcamentoPublico(headersDoIp(IP), "pagina");
    expect(restante).toBeGreaterThan(0);
    expect(restante).toBeLessThanOrEqual(900);

    vi.advanceTimersByTime(2_000);
    await expect(modulo.limitarOrcamentoPublico(headersDoIp(IP), "pagina")).resolves.toBeNull();
  });

  it("outro IP não herda o bloqueio", async () => {
    await invalidos(10);
    await expect(
      modulo.limitarOrcamentoPublico(headersDoIp("198.51.100.9"), "pagina"),
    ).resolves.toBeNull();
  });
});
