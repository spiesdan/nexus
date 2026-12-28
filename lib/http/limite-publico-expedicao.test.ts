// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const { checkRateLimit } = vi.hoisted(() => ({ checkRateLimit: vi.fn() }));

vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit }));

import {
  CREDENCIAL_PUBLICA_GET_POR_MINUTO,
  GLOBAL_PUBLICO_GET_POR_MINUTO,
  IP_PUBLICO_GET_POR_MINUTO,
  JANELA_PUBLICA_GET_SEG,
  limitarPublicoGet,
} from "@/lib/http/limite-publico-expedicao";

function contadorPorJanela(negarGlobais = false) {
  const contagem = new Map<string, number>();
  checkRateLimit.mockImplementation(
    async (bucket: string, limit: number, windowSec: number) => {
      if (negarGlobais && bucket === "exp:publico:get:global") {
        return { allowed: false, count: limit + 1, limit, window_sec: windowSec };
      }
      const count = (contagem.get(bucket) ?? 0) + 1;
      contagem.set(bucket, count);
      return { allowed: count <= limit, count, limit, window_sec: windowSec };
    },
  );
  return contagem;
}

function headersComXff(ip: string): Headers {
  return new Headers({ "x-forwarded-for": ip });
}

beforeEach(() => {
  checkRateLimit.mockReset();
});

describe("rate limit dos GETs públicos da Expedição (SEG-1401-01)", () => {
  it("rotacionar X-Forwarded-For não fura o balde por credencial (número do tracking)", async () => {
    contadorPorJanela();
    const numero = "SYNTH-TRK-A-0001";
    for (let i = 0; i < CREDENCIAL_PUBLICA_GET_POR_MINUTO; i += 1) {
      await expect(
        limitarPublicoGet(headersComXff(`198.51.100.${i % 250}`), {
          rota: "tracking_get",
          credencial: numero,
        }),
      ).resolves.toBeNull();
    }

    const retryAfter = await limitarPublicoGet(headersComXff("203.0.113.250"), {
      rota: "tracking_get",
      credencial: numero,
    });
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(JANELA_PUBLICA_GET_SEG);

    const chaves = checkRateLimit.mock.calls.map(([bucket]) => String(bucket));
    expect(chaves.some((k) => /^exp:publico:get:tracking_get:cred:[0-9a-f]{24}$/.test(k))).toBe(true);
    expect(chaves.some((k) => k.includes(numero))).toBe(false);
  });

  it("balde global segura mesmo quando credencial e IP mudam a cada requisição", async () => {
    contadorPorJanela(true);
    const retryAfter = await limitarPublicoGet(headersComXff("198.51.100.77"), {
      rota: "inspection_get",
      credencial: "credencial-sintetica-A",
    });
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(JANELA_PUBLICA_GET_SEG);
    expect(checkRateLimit).toHaveBeenCalledTimes(1);
    expect(checkRateLimit).toHaveBeenCalledWith(
      "exp:publico:get:global",
      GLOBAL_PUBLICO_GET_POR_MINUTO,
      JANELA_PUBLICA_GET_SEG,
    );
  });

  it("sem X-Forwarded-For nem x-real-ip não cria balde compartilhado 'local'", async () => {
    contadorPorJanela();
    const retryAfter = await limitarPublicoGet(new Headers(), {
      rota: "tracking_get",
      credencial: "SYNTH-TRK-A-0001",
    });
    expect(retryAfter).toBeNull();
    const chaves = checkRateLimit.mock.calls.map(([bucket]) => String(bucket));
    expect(chaves).toHaveLength(2);
    expect(chaves.some((k) => k.includes(":ip:"))).toBe(false);
    expect(chaves.some((k) => k.includes("local"))).toBe(false);
  });

  it("balde por IP segura ao rotacionar credenciais com o mesmo IP", async () => {
    contadorPorJanela();
    for (let i = 0; i < IP_PUBLICO_GET_POR_MINUTO; i += 1) {
      await expect(
        limitarPublicoGet(headersComXff("203.0.113.9"), {
          rota: "inspection_get",
          credencial: `credencial-sintetica-${i}`,
        }),
      ).resolves.toBeNull();
    }
    const retryAfter = await limitarPublicoGet(headersComXff("203.0.113.9"), {
      rota: "inspection_get",
      credencial: "credencial-sintetica-final",
    });
    expect(retryAfter).not.toBeNull();
    const chaves = checkRateLimit.mock.calls.map(([bucket]) => String(bucket));
    expect(chaves.some((k) => /^exp:publico:get:inspection_get:ip:[0-9a-f]{24}$/.test(k))).toBe(true);
    expect(chaves.some((k) => k.includes("203.0.113.9"))).toBe(false);
  });

  it("inspeção usa namespace próprio e nunca grava o token cru na chave", async () => {
    contadorPorJanela();
    const credencial = ["tok", "inspection", "g2", "1234567890"].join("-");
    await expect(
      limitarPublicoGet(headersComXff("198.51.100.20"), {
        rota: "inspection_get",
        credencial,
      }),
    ).resolves.toBeNull();
    const chaves = checkRateLimit.mock.calls.map(([bucket]) => String(bucket));
    expect(chaves.some((k) => /^exp:publico:get:inspection_get:cred:[0-9a-f]{24}$/.test(k))).toBe(true);
    expect(chaves.some((k) => k.includes(credencial))).toBe(false);
  });
});
