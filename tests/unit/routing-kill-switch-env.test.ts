/**
 * B-6 — `ROUTING_AUTO_KILL_SWITCH` documentada nos dois lugares, default não
 * acionado e valor inválido não derruba o boot (mesmo padrão de
 * `MERCOS_PAUSADO`/`AI_BUDGET_ENFORCEMENT`).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

const loggerMock = vi.hoisted(() => ({
  warn: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
}));
vi.mock("@/lib/logger", () => ({ logger: loggerMock }));

const ORIGINAL = process.env.ROUTING_AUTO_KILL_SWITCH;

afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.ROUTING_AUTO_KILL_SWITCH;
  else process.env.ROUTING_AUTO_KILL_SWITCH = ORIGINAL;
  vi.resetModules();
});

describe("env do kill switch de roteamento", () => {
  it("está em lib/env.ts e no .env.example com default false", () => {
    const raiz = join(__dirname, "..", "..");
    const envSource = readFileSync(join(raiz, "lib/env.ts"), "utf8");
    const example = readFileSync(join(raiz, ".env.example"), "utf8");
    expect(envSource).toMatch(
      /ROUTING_AUTO_KILL_SWITCH:\s*z\.string\(\)\.optional\(\)\.default\("false"\)/,
    );
    expect(example).toMatch(/^ROUTING_AUTO_KILL_SWITCH=false$/m);
  });

  it("ausente usa default false e não aciona", async () => {
    delete process.env.ROUTING_AUTO_KILL_SWITCH;
    vi.resetModules();
    const { env } = await import("@/lib/env");
    const { routingKillSwitchAtivo } = await import("@/lib/routing/kill-switch");
    expect(env.ROUTING_AUTO_KILL_SWITCH).toBe("false");
    expect(routingKillSwitchAtivo()).toBe(false);
  });

  it("valor inválido não derruba o boot e mantém o default não acionado", async () => {
    process.env.ROUTING_AUTO_KILL_SWITCH = "lixo";
    vi.resetModules();
    const { env } = await import("@/lib/env");
    const { routingKillSwitchAtivo } = await import("@/lib/routing/kill-switch");
    expect(env.ROUTING_AUTO_KILL_SWITCH).toBe("lixo");
    expect(routingKillSwitchAtivo()).toBe(false);
    expect(loggerMock.warn).toHaveBeenCalled();
  });

  it.each(["true", "1", "on"])("valor %j aciona", async (valor) => {
    process.env.ROUTING_AUTO_KILL_SWITCH = valor;
    vi.resetModules();
    const { routingKillSwitchAtivo } = await import("@/lib/routing/kill-switch");
    expect(routingKillSwitchAtivo()).toBe(true);
  });
});
