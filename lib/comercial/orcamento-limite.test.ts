/**
 * O rate limit do link público — números do parecer.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import { checkRateLimit, peekRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { limitarOrcamentoPublico, registrarCodigoInvalido } from "./orcamento-limite";

vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({
  checkRateLimit: vi.fn(),
  peekRateLimit: vi.fn(),
}));

const HEADERS = new Headers({ "x-forwarded-for": "203.0.113.7" });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(checkRateLimit).mockResolvedValue({
    allowed: true,
    count: 1,
    limit: 30,
    window_sec: 60,
  } as never);
  vi.mocked(peekRateLimit).mockResolvedValue(0 as never);
});

describe("limitarOrcamentoPublico", () => {
  it("barra pelo global antes de qualquer outro balde", async () => {
    vi.mocked(checkRateLimit).mockResolvedValueOnce({
      allowed: false,
      count: 5001,
      limit: 5000,
      window_sec: 60,
    } as never);
    await expect(limitarOrcamentoPublico(HEADERS, "pagina")).resolves.toBe(60);
    expect(peekRateLimit).not.toHaveBeenCalled();
  });

  it("bloqueio por inválidos vale 15 min, mesmo com balde normal livre", async () => {
    vi.mocked(peekRateLimit).mockResolvedValue(1 as never);
    await expect(limitarOrcamentoPublico(HEADERS, "pagina")).resolves.toBe(900);
  });

  it("página e PDF têm tetos diferentes por IP", async () => {
    await limitarOrcamentoPublico(HEADERS, "pagina");
    expect(checkRateLimit).toHaveBeenCalledWith(expect.stringContaining("pagina"), 30, 60);

    await limitarOrcamentoPublico(HEADERS, "pdf");
    expect(checkRateLimit).toHaveBeenCalledWith(expect.stringContaining("pdf"), 10, 60);
  });

  it("sem IP, o balde por IP não é usado (só o global)", async () => {
    const semIp = new Headers();
    await limitarOrcamentoPublico(semIp, "pagina");
    expect(checkRateLimit).toHaveBeenCalledTimes(1);
    expect(checkRateLimit).toHaveBeenCalledWith("orq:publico:global", 5000, 60);
  });
});

describe("registrarCodigoInvalido", () => {
  it("a 11ª tentativa cria o bloqueio de 15 min", async () => {
    vi.mocked(checkRateLimit)
      .mockResolvedValueOnce({ allowed: false, count: 11, limit: 10, window_sec: 600 } as never)
      .mockResolvedValueOnce({ allowed: true, count: 1, limit: 1, window_sec: 900 } as never);

    await registrarCodigoInvalido(HEADERS);

    expect(checkRateLimit).toHaveBeenNthCalledWith(1, expect.stringContaining("invalido"), 10, 600);
    expect(checkRateLimit).toHaveBeenNthCalledWith(2, expect.stringContaining("bloqueio"), 1, 900);
  });

  it("sem IP não cria balde compartilhado", async () => {
    await registrarCodigoInvalido(new Headers());
    expect(checkRateLimit).not.toHaveBeenCalled();
  });
});
