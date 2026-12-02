/**
 * O COOLDOWN DO LINK PÚBLICO — contra um Redis falso com TTL.
 *
 * O defeito que este arquivo trava: `checkRateLimit` usa janela FIXA e a chave
 * carrega `floor(now/600)`. Um bloqueio "de 15 min" armado a 1 s do fim da
 * janela morria em 1 s, e 10 inválidos no fim de uma janela mais 10 no início da
 * seguinte não bloqueavam nada. Aqui o tempo é controlado e o Redis falso
 * honra TTL, então o caso de fronteira é medível — antes do conserto ele passa
 * (nada bloqueia) e falha nestas asserções.
 */
import { createHash } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { limitarOrcamentoPublico, registrarCodigoInvalido } from "./orcamento-limite";

const redisFalso = vi.hoisted(() => ({
  dados: new Map<string, { valor: number; expiraEm: number | null }>(),
}));

vi.mock("@upstash/redis", () => ({
  Redis: class {
    async incr(chave: string): Promise<number> {
      const agora = Date.now();
      const atual = redisFalso.dados.get(chave);
      if (!atual || (atual.expiraEm !== null && atual.expiraEm <= agora)) {
        redisFalso.dados.set(chave, { valor: 1, expiraEm: null });
        return 1;
      }
      atual.valor += 1;
      return atual.valor;
    }

    async expire(chave: string, seg: number): Promise<number> {
      const atual = redisFalso.dados.get(chave);
      if (atual) atual.expiraEm = Date.now() + seg * 1000;
      return atual ? 1 : 0;
    }

    async set(chave: string, valor: number, opcoes?: { ex?: number }): Promise<string> {
      redisFalso.dados.set(chave, {
        valor,
        expiraEm: opcoes?.ex ? Date.now() + opcoes.ex * 1000 : null,
      });
      return "OK";
    }

    async ttl(chave: string): Promise<number> {
      const atual = redisFalso.dados.get(chave);
      if (!atual) return -2;
      if (atual.expiraEm === null) return -1;
      return Math.max(0, Math.ceil((atual.expiraEm - Date.now()) / 1000));
    }

    async get(chave: string): Promise<string | null> {
      const atual = redisFalso.dados.get(chave);
      return atual ? String(atual.valor) : null;
    }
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
const headersDoIp = (ip: string) => new Headers({ "x-forwarded-for": ip });
const sufixoDoIp = (ip: string) => createHash("sha256").update(ip).digest("hex").slice(0, 24);

async function invalidos(vezes: number, ip = IP): Promise<void> {
  for (let i = 0; i < vezes; i++) await registrarCodigoInvalido(headersDoIp(ip));
}

beforeEach(() => {
  redisFalso.dados.clear();
  vi.useFakeTimers();
  vi.setSystemTime(new Date(BASE));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("bloqueio por inválidos", () => {
  it("10 no fim de uma janela + 1 logo depois da virada CONTINUA bloqueado", async () => {
    // A virada de janela de `checkRateLimit` é exatamente o que liberava antes.
    vi.setSystemTime(new Date(FIM_DA_JANELA));
    await invalidos(10);

    vi.advanceTimersByTime(2_000); // nova janela de calendário
    await invalidos(1);

    await expect(limitarOrcamentoPublico(headersDoIp(IP), "pagina")).resolves.not.toBeNull();
  });

  it("899 s depois do último inválido ainda bloqueia; 901 s libera", async () => {
    await invalidos(10);

    vi.advanceTimersByTime(899_000);
    const restante = await limitarOrcamentoPublico(headersDoIp(IP), "pagina");
    expect(restante).toBeGreaterThan(0);
    expect(restante).toBeLessThanOrEqual(900);

    vi.advanceTimersByTime(2_000);
    await expect(limitarOrcamentoPublico(headersDoIp(IP), "pagina")).resolves.toBeNull();
  });

  it("o bloqueio não afeta outro IP", async () => {
    await invalidos(10, "203.0.113.7");
    await expect(
      limitarOrcamentoPublico(headersDoIp("198.51.100.9"), "pagina"),
    ).resolves.toBeNull();
  });

  it("contador sem janela de calendário na chave e bloqueio com TTL de 900 s", async () => {
    await invalidos(10);

    const sufixo = sufixoDoIp(IP);
    const contador = redisFalso.dados.get(`orq:publico:invalido:${sufixo}`);
    const bloqueio = redisFalso.dados.get(`orq:publico:bloqueio:${sufixo}`);

    // Se a chave carregasse `:windowStart`, o TTL reiniciaria na virada e o
    // bloqueio voltaria a ser calendário.
    expect(redisFalso.dados.has(`orq:publico:invalido:${sufixo}:${BASE / 600_000}`)).toBe(false);
    expect(contador).toBeDefined();
    expect(bloqueio?.expiraEm).toBe(BASE + 900_000);
  });
});
