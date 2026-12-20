/**
 * Worker de roteamento com kill switch (B-6).
 *
 * Prova, com admin mockado (sem banco):
 *  - switch acionado: NÃO reivindica, NÃO atualiza, NÃO atribui, não consome
 *    eventos; resumo traz kill_switch_ativo:true + pendentes_ignorados;
 *  - switch desligado + round_robin + elegível: atribui como antes;
 *  - manual: não atribui;
 *  - a env é lida no momento da execução (religar não exige remontar módulo).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const envMock = vi.hoisted(() => ({ ROUTING_AUTO_KILL_SWITCH: "false" }));
const loggerMock = vi.hoisted(() => ({
  warn: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
}));
const eligiblesMock = vi.hoisted(() => vi.fn());
const adminAtual = vi.hoisted(() => ({ atual: null as unknown }));

vi.mock("@/lib/env", () => ({ env: envMock }));
vi.mock("@/lib/logger", () => ({ logger: loggerMock }));
vi.mock("@/lib/routing/eligibles", () => ({
  loadEligibleAttendants: eligiblesMock,
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => adminAtual.atual,
}));

const ORG = "11111111-1111-4111-8111-111111111111";
const CONV = "22222222-2222-4222-8222-222222222222";
const CONTACT = "33333333-3333-4333-8333-333333333333";
const AGENT_USER = "44444444-4444-4444-8444-444444444444";

type Chamada = {
  tabela: string;
  op: string;
  values?: unknown;
  filtros: unknown[][];
};

function estadoPadrao(over: Partial<{ routing: unknown; eventoConsumido: boolean; conversa: unknown }> = {}) {
  return {
    eventos: [
      {
        id: "evt-1",
        organization_id: ORG,
        payload: { organization_id: ORG, conversation_id: CONV },
        metadata: {},
        consumed_by: over.eventoConsumido ? ["worker.routing.v1"] : [],
        attempts: 0,
      },
    ],
    settings: { routing: over.routing ?? { mode: "round_robin" } },
    conversa:
      over.conversa ?? {
        id: CONV,
        organization_id: ORG,
        contact_id: CONTACT,
        assigned_to_user_id: null,
        status: "open",
      },
    chamadas: [] as Chamada[],
    rpcs: [] as Array<{ fn: string; args: unknown }>,
  };
}

function fakeAdmin(estado: ReturnType<typeof estadoPadrao>) {
  const from = (tabela: string) => {
    let op = "select";
    let values: unknown;
    const filtros: unknown[][] = [];
    const chain: Record<string, unknown> = {};
    for (const m of ["eq", "or", "order", "limit", "is", "in"]) {
      chain[m] = (...args: unknown[]) => {
        if (m === "eq" || m === "is") filtros.push([m, ...args]);
        return chain;
      };
    }
    chain.select = () => chain;
    chain.update = (v: unknown) => {
      op = "update";
      values = v;
      estado.chamadas.push({ tabela, op, values, filtros });
      return chain;
    };
    chain.insert = (v: unknown) => {
      op = "insert";
      values = v;
      estado.chamadas.push({ tabela, op, values, filtros });
      return chain;
    };
    chain.delete = () => {
      op = "delete";
      estado.chamadas.push({ tabela, op, filtros });
      return chain;
    };
    chain.maybeSingle = async () => {
      if (tabela === "event_log" && op === "update") {
        return { data: { id: "evt-1" }, error: null };
      }
      if (tabela === "conversations") {
        return { data: estado.conversa, error: null };
      }
      if (tabela === "organizations") {
        return { data: { settings: estado.settings }, error: null };
      }
      return { data: null, error: null };
    };
    chain.then = (resolve: (v: unknown) => unknown) => {
      if (op === "select" && tabela === "event_log") {
        estado.chamadas.push({ tabela, op, filtros });
        return Promise.resolve({ data: estado.eventos, error: null }).then(resolve);
      }
      return Promise.resolve({ data: null, error: null }).then(resolve);
    };
    return chain;
  };
  return {
    from,
    rpc: async (fn: string, args: unknown) => {
      estado.rpcs.push({ fn, args });
      return { data: [{ id: CONV }], error: null };
    },
  };
}

async function rodarCom(estado: ReturnType<typeof estadoPadrao>, opts?: { killSwitchAtivo?: boolean }) {
  adminAtual.atual = fakeAdmin(estado);
  const { runRoutingWorker } = await import("./worker");
  return runRoutingWorker(opts);
}

beforeEach(() => {
  vi.clearAllMocks();
  envMock.ROUTING_AUTO_KILL_SWITCH = "false";
  eligiblesMock.mockResolvedValue([
    { userId: AGENT_USER, currentLoad: 0, lastAssignedAt: null },
  ]);
  vi.resetModules();
});

describe("worker de roteamento × kill switch (B-6)", () => {
  it("kill switch acionado: não reivindica, não atualiza, não atribui e não consome evento", async () => {
    const estado = estadoPadrao();
    const summary = await rodarCom(estado, { killSwitchAtivo: true });
    expect(summary).toMatchObject({
      batch_size: 0,
      kill_switch_ativo: true,
      pendentes_ignorados: 1,
      errors: [],
    });
    expect(summary.outcomes.assigned).toBe(0);
    expect(estado.chamadas.filter((c) => c.op === "update")).toEqual([]);
    expect(estado.rpcs).toEqual([]);
    expect(eligiblesMock).not.toHaveBeenCalled();
    expect(estado.eventos[0]!.consumed_by).toEqual([]);
    expect(loggerMock.warn).toHaveBeenCalled();
  });

  it("kill switch desligado + round_robin + elegível: atribui como antes", async () => {
    const estado = estadoPadrao();
    const summary = await rodarCom(estado, { killSwitchAtivo: false });
    expect(summary).toMatchObject({
      batch_size: 1,
      kill_switch_ativo: false,
      pendentes_ignorados: 0,
    });
    expect(summary.outcomes.assigned).toBe(1);
    expect(estado.rpcs).toHaveLength(1);
    expect(estado.rpcs[0]).toMatchObject({
      fn: "fn_conversation_assign",
      args: expect.objectContaining({
        p_organization_id: ORG,
        p_conversation_id: CONV,
        p_to_user_id: AGENT_USER,
        p_reason: "routing",
      }),
    });
  });

  it("modo manual (default): não atribui e marca o evento como skipped_manual", async () => {
    const estado = estadoPadrao({ routing: { mode: "manual" } });
    const summary = await rodarCom(estado, { killSwitchAtivo: false });
    expect(summary.outcomes.skipped_manual).toBe(1);
    expect(summary.outcomes.assigned).toBe(0);
    expect(estado.rpcs).toEqual([]);
  });

  it("lê a env no momento da execução: ligar a env bloqueia a próxima rodada", async () => {
    const estadoAtivo = estadoPadrao();
    envMock.ROUTING_AUTO_KILL_SWITCH = "true";
    const bloqueado = await rodarCom(estadoAtivo);
    expect(bloqueado.kill_switch_ativo).toBe(true);
    expect(estadoAtivo.chamadas.filter((c) => c.op === "update")).toEqual([]);

    const estadoLivre = estadoPadrao();
    envMock.ROUTING_AUTO_KILL_SWITCH = "false";
    const liberado = await rodarCom(estadoLivre);
    expect(liberado.kill_switch_ativo).toBe(false);
    expect(liberado.outcomes.assigned).toBe(1);
  });
});
