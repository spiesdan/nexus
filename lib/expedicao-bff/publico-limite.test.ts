// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const { checkRateLimit } = vi.hoisted(() => ({ checkRateLimit: vi.fn() }));

vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    throw new Error("nao_deve_tocar_no_banco");
  },
}));

import {
  consumirLimitePublico,
  GLOBAL_PUBLICO_POST_POR_MINUTO,
  LIMITE_CREDENCIAL_POR_ROTA,
} from "@/lib/expedicao-bff/publico";

/**
 * SEG-1400-01 — rate limit dos POSTs públicos (verify/resposta) em três
 * camadas: global (5000/min, sem header), por credencial em hash (número/token:
 * trocar X-Forwarded-For não zera) e por IP via `ipDoCliente` (sem IP não cria
 * balde compartilhado "local"). O valor cru nunca entra na chave.
 */
function contadorPorJanela(negarGlobal = false) {
  const contagem = new Map<string, number>();
  checkRateLimit.mockImplementation(
    async (bucket: string, limit: number, windowSec: number) => {
      if (negarGlobal && bucket === "exp:publico:post:global") {
        return { allowed: false, count: limit + 1, limit, window_sec: windowSec };
      }
      const count = (contagem.get(bucket) ?? 0) + 1;
      contagem.set(bucket, count);
      return { allowed: count <= limit, count, limit, window_sec: windowSec };
    },
  );
  return contagem;
}

function headersXff(ip: string): Headers {
  return new Headers({ "x-forwarded-for": ip });
}

beforeEach(() => {
  checkRateLimit.mockReset();
});

describe("consumirLimitePublico — POSTs públicos da Expedição (SEG-1400-01)", () => {
  it("X-Forwarded-For rotativo não fura o limite por número (hash, sem o número cru)", async () => {
    contadorPorJanela();
    const numero = "SYNTH-TRK-ROTA-0001";
    const tetoCredencial = LIMITE_CREDENCIAL_POR_ROTA.tracking_verify;
    expect(tetoCredencial).toBe(15);
    for (let i = 0; i < tetoCredencial; i += 1) {
      await expect(
        consumirLimitePublico(headersXff(`198.51.100.${i + 1}`), "tracking_verify", 10, 60, numero),
      ).resolves.toEqual({ permitido: true, retryAfterSec: 0 });
    }

    const negado = await consumirLimitePublico(
      headersXff("203.0.113.250"),
      "tracking_verify",
      10,
      60,
      numero,
    );
    expect(negado.permitido).toBe(false);
    expect(negado.retryAfterSec).toBeGreaterThanOrEqual(1);
    expect(negado.retryAfterSec).toBeLessThanOrEqual(60);

    const chaves = checkRateLimit.mock.calls.map(([bucket]) => String(bucket));
    expect(chaves[0]).toBe("exp:publico:post:global");
    expect(chaves.some((k) => /^exp:publico:post:tracking_verify:cred:[0-9a-f]{24}$/.test(k))).toBe(
      true,
    );
    expect(chaves.some((k) => k.includes(numero))).toBe(false);
    expect(chaves.some((k) => k.includes("203.0.113.250"))).toBe(false);
  });

  it("balde global segura mesmo trocando credencial e IP a cada requisição", async () => {
    contadorPorJanela(true);
    const negado = await consumirLimitePublico(
      headersXff("198.51.100.77"),
      "inspection_resposta",
      20,
      60,
      "token-sintetico-qualquer",
    );
    expect(negado.permitido).toBe(false);
    expect(negado.retryAfterSec).toBeGreaterThanOrEqual(1);
    expect(negado.retryAfterSec).toBeLessThanOrEqual(60);
    expect(checkRateLimit).toHaveBeenCalledTimes(1);
    expect(checkRateLimit).toHaveBeenCalledWith(
      "exp:publico:post:global",
      GLOBAL_PUBLICO_POST_POR_MINUTO,
      60,
    );
  });

  it("sem X-Forwarded-For nem x-real-ip não cria balde por IP nem 'local'", async () => {
    contadorPorJanela();
    const r = await consumirLimitePublico(
      new Headers(),
      "tracking_verify",
      10,
      60,
      "SYNTH-TRK-ROTA-0002",
    );
    expect(r.permitido).toBe(true);
    const chaves = checkRateLimit.mock.calls.map(([bucket]) => String(bucket));
    expect(chaves).toHaveLength(2);
    expect(chaves.some((k) => k.includes(":ip:"))).toBe(false);
    expect(chaves.some((k) => k.includes("local"))).toBe(false);
  });

  it("x-real-ip é usado quando não há X-Forwarded-For (ipDoCliente)", async () => {
    contadorPorJanela();
    await consumirLimitePublico(
      new Headers({ "x-real-ip": "203.0.113.9" }),
      "tracking_verify",
      10,
      60,
      "SYNTH-TRK-ROTA-0003",
    );
    await consumirLimitePublico(
      new Headers({ "x-real-ip": "203.0.113.9" }),
      "tracking_verify",
      10,
      60,
      "SYNTH-TRK-ROTA-0004",
    );
    const chaves = checkRateLimit.mock.calls.map(([bucket]) => String(bucket));
    const ipKeys = chaves.filter((k) => k.includes(":ip:"));
    expect(ipKeys).toHaveLength(2);
    expect(ipKeys[0]).toBe(ipKeys[1]);
    expect(/^exp:publico:post:tracking_verify:ip:[0-9a-f]{24}$/.test(ipKeys[0]!)).toBe(true);
    expect(chaves.some((k) => k.includes("local") || k.includes("203.0.113.9"))).toBe(false);
  });

  it("credencial vazia não cria balde por credencial", async () => {
    contadorPorJanela();
    await consumirLimitePublico(headersXff("198.51.100.30"), "tracking_verify", 10, 60, "   ");
    const chaves = checkRateLimit.mock.calls.map(([bucket]) => String(bucket));
    expect(chaves).toHaveLength(2);
    expect(chaves.some((k) => k.includes(":cred:"))).toBe(false);
  });

  it("token de inspeção tem namespace próprio e nunca entra cru na chave", async () => {
    contadorPorJanela();
    const token = ["tok", "inspection", "g2", "1234567890"].join("-");
    const tetoCredencial = LIMITE_CREDENCIAL_POR_ROTA.inspection_resposta;
    expect(tetoCredencial).toBe(30);
    for (let i = 0; i < tetoCredencial; i += 1) {
      await expect(
        consumirLimitePublico(
          headersXff(`198.51.100.${i + 1}`),
          "inspection_resposta",
          20,
          60,
          token,
        ),
      ).resolves.toEqual({ permitido: true, retryAfterSec: 0 });
    }
    const negado = await consumirLimitePublico(
      headersXff("203.0.113.251"),
      "inspection_resposta",
      20,
      60,
      token,
    );
    expect(negado.permitido).toBe(false);
    const chaves = checkRateLimit.mock.calls.map(([bucket]) => String(bucket));
    expect(
      chaves.some((k) => /^exp:publico:post:inspection_resposta:cred:[0-9a-f]{24}$/.test(k)),
    ).toBe(true);
    expect(chaves.some((k) => k.includes(token))).toBe(false);
  });
});
