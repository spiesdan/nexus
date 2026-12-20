/**
 * B-6 — cron `routing-worker` com kill switch ativo: avisa no log e audita
 * quando há eventos pendentes bloqueados; não audita tick vazio.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const SEGREDO = vi.hoisted(() => "segredo-de-cron-teste");
const mocks = vi.hoisted(() => ({
  runRoutingWorker: vi.fn(),
  audit: vi.fn(),
  loggerWarn: vi.fn(),
  loggerError: vi.fn(),
}));

vi.mock("@/lib/env", () => ({
  env: { INTERNAL_CRON_SECRET: SEGREDO, INTERNAL_SECRET: "" },
}));
vi.mock("@/lib/routing/worker", () => ({ runRoutingWorker: mocks.runRoutingWorker }));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/logger", () => ({
  logger: { warn: mocks.loggerWarn, error: mocks.loggerError, info: vi.fn() },
}));

import { GET } from "@/app/api/v1/cron/routing-worker/route";

const OUTCOMES = {
  assigned: 0,
  skipped_manual: 0,
  skipped_already_assigned: 0,
  skipped_unsupported_mode: 0,
  requeued_no_eligible: 0,
  dead_no_eligible: 0,
  skipped_conv_missing: 0,
  skipped_invalid_payload: 0,
  assign_lost_race: 0,
  error: 0,
};

function req(): Request {
  return new Request("http://localhost/api/v1/cron/routing-worker", {
    headers: { authorization: `Bearer ${SEGREDO}` },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("cron routing-worker × kill switch ativo", () => {
  it("com pendentes bloqueados: audita e avisa, e devolve o estado no resumo", async () => {
    mocks.runRoutingWorker.mockResolvedValue({
      batch_size: 0,
      outcomes: OUTCOMES,
      errors: [],
      kill_switch_ativo: true,
      pendentes_ignorados: 2,
    });
    const res = await GET(req() as never);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: Record<string, unknown> };
    expect(body.data).toMatchObject({
      kill_switch_ativo: true,
      pendentes_ignorados: 2,
      batch_size: 0,
    });
    expect(mocks.loggerWarn).toHaveBeenCalledTimes(1);
    expect(mocks.audit).toHaveBeenCalledTimes(1);
    expect(mocks.audit.mock.calls[0]?.[0]).toMatchObject({
      action: "routing.worker_run",
      metadata: expect.objectContaining({
        kill_switch_ativo: true,
        pendentes_ignorados: 2,
      }),
    });
  });

  it("kill switch ativo sem pendentes não audita nem avisa (tick vazio)", async () => {
    mocks.runRoutingWorker.mockResolvedValue({
      batch_size: 0,
      outcomes: OUTCOMES,
      errors: [],
      kill_switch_ativo: true,
      pendentes_ignorados: 0,
    });
    const res = await GET(req() as never);
    expect(res.status).toBe(200);
    expect(mocks.loggerWarn).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });
});
