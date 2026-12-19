/**
 * Kill switch global do roteamento (B-6): leitura segura da env e aviso para
 * valor inválido sem derrubar o boot.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const loggerMock = vi.hoisted(() => ({
  warn: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
}));

vi.mock("@/lib/logger", () => ({ logger: loggerMock }));

import {
  __resetAvisoKillSwitchParaTeste,
  routingKillSwitchAtivo,
} from "./kill-switch";

beforeEach(() => {
  vi.clearAllMocks();
  __resetAvisoKillSwitchParaTeste();
});

describe("routingKillSwitchAtivo", () => {
  it.each(["true", "TRUE", " true ", "1", "on", "ON"])(
    "aciona com %j",
    (valor) => {
      expect(routingKillSwitchAtivo(valor)).toBe(true);
    },
  );

  it.each(["false", "FALSE", "0", "off", "", "   ", undefined, null])(
    "default não acionado com %j",
    (valor) => {
      expect(routingKillSwitchAtivo(valor)).toBe(false);
    },
  );

  it("valor explícito inválido loga aviso e mantém o default não acionado", () => {
    expect(routingKillSwitchAtivo("lixo")).toBe(false);
    expect(loggerMock.warn).toHaveBeenCalledTimes(1);
    expect(String(loggerMock.warn.mock.calls[0]?.[0])).toContain("ROUTING_AUTO_KILL_SWITCH");
  });

  it("não repete o aviso do mesmo valor inválido a cada tick", () => {
    routingKillSwitchAtivo("lixo");
    routingKillSwitchAtivo("lixo");
    expect(loggerMock.warn).toHaveBeenCalledTimes(1);
    routingKillSwitchAtivo("outro-lixo");
    expect(loggerMock.warn).toHaveBeenCalledTimes(2);
  });
});
