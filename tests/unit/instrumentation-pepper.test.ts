/**
 * O BOOT NÃO PODE LANÇAR POR PEPPER CURTO.
 *
 * `instrumentation.register()` roda antes de qualquer request; um throw ali
 * derruba o app inteiro, o oposto do fail-closed escopado (503 no link). Este
 * teste chama o register de verdade com pepper de 10 chars.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@sentry/nextjs", () => ({
  captureRequestError: vi.fn(),
  init: vi.fn(),
}));

vi.mock("@/lib/billing/config", () => ({
  validarConfiguracaoStripe: vi.fn(),
}));

const ORIGINAL = { ...process.env };

beforeEach(() => {
  vi.resetModules();
  process.env.NEXT_RUNTIME = "nodejs";
  process.env.ORCAMENTO_CODE_PEPPER = "1234567890";
  process.env.INTERNAL_SECRET = "s".repeat(32);
});

describe("instrumentation.register com pepper curto", () => {
  it("resolve sem lançar (o app sobe; /o/ responde 503)", async () => {
    const { register } = await import("@/instrumentation");
    await expect(register()).resolves.toBeUndefined();
  });

  it("com pepper válido também resolve", async () => {
    process.env.ORCAMENTO_CODE_PEPPER = "p".repeat(44);
    const { register } = await import("@/instrumentation");
    await expect(register()).resolves.toBeUndefined();
  });
});

afterEach(() => {
  process.env = { ...ORIGINAL };
});
