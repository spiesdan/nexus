/**
 * O rate limit do link público — fiação da rota.
 *
 * O comportamento temporal do bloqueio (fronteira de janela, TTL de 900 s,
 * isolamento por IP) é medido contra a implementação real em
 * `orcamento-limite.cooldown.test.ts` e `orcamento-limite.memoria.test.ts`;
 * aqui só se cobra que a rota use os baldes certos.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  checkRateLimit,
  cooldownRestanteSec,
  registrarTentativaCooldown,
} from "@/lib/ai/dispatcher/rate-limit";
import { limitarOrcamentoPublico, registrarCodigoInvalido } from "./orcamento-limite";

vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({
  checkRateLimit: vi.fn(),
  cooldownRestanteSec: vi.fn(),
  registrarTentativaCooldown: vi.fn(),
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
  vi.mocked(cooldownRestanteSec).mockResolvedValue(0 as never);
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
    expect(cooldownRestanteSec).not.toHaveBeenCalled();
  });

  it("bloqueio ativo devolve o tempo que FALTA, não 900 fixo", async () => {
    vi.mocked(cooldownRestanteSec).mockResolvedValue(870 as never);
    await expect(limitarOrcamentoPublico(HEADERS, "pagina")).resolves.toBe(870);
    // Barrado antes do balde de página/PDF: um 429 não pode custar um incremento.
    expect(checkRateLimit).toHaveBeenCalledTimes(1);
  });

  it("página e PDF têm tetos diferentes por IP (janela fixa, sem mudança)", async () => {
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
    expect(cooldownRestanteSec).not.toHaveBeenCalled();
  });
});

describe("registrarCodigoInvalido", () => {
  it("conta no balde ancorado e arma o cooldown de 15 min no mesmo IP", async () => {
    await registrarCodigoInvalido(HEADERS);

    expect(registrarTentativaCooldown).toHaveBeenCalledTimes(1);
    const cfg = vi.mocked(registrarTentativaCooldown).mock.calls[0]![0];
    expect(cfg.limite).toBe(10);
    expect(cfg.janelaSec).toBe(600);
    expect(cfg.bloqueioSec).toBe(900);
    // As duas chaves saem do MESMO hash de IP e nenhuma carrega janela de calendário.
    const sufixo = cfg.bucket.replace("orq:publico:invalido:", "");
    expect(cfg.bloqueio).toBe(`orq:publico:bloqueio:${sufixo}`);
    expect(sufixo).not.toMatch(/\d{6,}/);
  });

  it("sem IP não cria balde compartilhado", async () => {
    await registrarCodigoInvalido(new Headers());
    expect(registrarTentativaCooldown).not.toHaveBeenCalled();
  });
});
