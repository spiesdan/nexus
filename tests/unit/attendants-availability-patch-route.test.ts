/**
 * C1-F — PATCH /api/v1/attendants/availability/[user_id]
 *
 * Autorização: o próprio atendente agent+ altera a própria linha; manager+
 * altera qualquer membro da org; agent não altera terceiro (403 sem escrita).
 * O organization_id vem SEMPRE do activeOrg, nunca do body.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { audit } from "@/lib/audit";
import { createClient } from "@/lib/supabase/server";
import { ROLE_RANK, type AuthUser, type Role } from "@/lib/auth/types";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

const ORG = "22222222-2222-4222-8222-222222222222";
const ANA = "11111111-1111-4111-8111-111111111111";
const BRUNO = "99999999-9999-4999-8999-999999999999";

const JANELA = { dow: 1, start: "08:00", end: "18:00" };
const SCHEDULE = { timezone: "America/Sao_Paulo", windows: [JANELA] };

const escritas: Array<Record<string, unknown>> = [];
let membros: Array<{ user_id: string }> = [];

function sessao(papel: Role) {
  const user: AuthUser = {
    id: ANA,
    email: "ana@example.com",
    full_name: "Ana",
    avatar_url: null,
    is_platform_admin: false,
    idioma: "pt-BR",
    organizations: [{ organization_id: ORG, organization_name: "Org", role: papel }],
  };
  vi.mocked(requireRole).mockImplementation(async (min: Role) =>
    ROLE_RANK[papel] >= ROLE_RANK[min]
      ? { ok: true, user, org: { orgId: ORG, name: "Org", role: papel } }
      : { ok: false, response: fail("forbidden_role", `Requer role >= ${min}.`, 403, {}) },
  );
}

function fakeSupabase() {
  return {
    from: (tabela: string) => {
      if (tabela === "user_organizations") {
        const filtros: Record<string, unknown> = {};
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const chain: any = {
          select: () => chain,
          eq: (col: string, val: unknown) => {
            filtros[col] = val;
            return chain;
          },
          is: () => chain,
          maybeSingle: async () => ({
            data: membros.find((m) => m.user_id === filtros.user_id) ?? null,
            error: null,
          }),
        };
        return chain;
      }
      if (tabela === "attendant_availability") {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const chain: any = {
          upsert: (payload: Record<string, unknown>) => {
            escritas.push(payload);
            return chain;
          },
          select: () => chain,
          single: async () => ({
            data: {
              user_id: escritas[escritas.length - 1]?.user_id,
              is_available: false,
              capacity: 5,
              schedule: SCHEDULE,
              last_heartbeat_at: null,
              updated_at: "2026-12-18T12:00:00.000Z",
            },
            error: null,
          }),
        };
        return chain;
      }
      throw new Error(`tabela inesperada no teste: ${tabela}`);
    },
  };
}

function patchRequest(target: string, body: unknown) {
  return new NextRequest(`http://localhost/api/v1/attendants/availability/${target}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function chamarPATCH(target: string, body: unknown) {
  const { PATCH } = await import("@/app/api/v1/attendants/availability/[user_id]/route");
  return PATCH(patchRequest(target, body), {
    params: Promise.resolve({ user_id: target }),
  });
}

beforeEach(() => {
  escritas.length = 0;
  membros = [];
  vi.mocked(audit).mockClear();
  vi.mocked(createClient).mockResolvedValue(fakeSupabase() as never);
});

describe("PATCH /api/v1/attendants/availability/[user_id] — C1-F", () => {
  it("agent altera a PRÓPRIA jornada com schedule → 200, upsert na org ativa e audit", async () => {
    sessao("agent");

    const res = await chamarPATCH(ANA, { schedule: SCHEDULE });
    expect(res.status).toBe(200);

    expect(escritas).toHaveLength(1);
    const payload = escritas[0] ?? {};
    expect(payload).toMatchObject({
      organization_id: ORG,
      user_id: ANA,
      schedule: SCHEDULE,
    });
    // Só a jornada foi gravada: capacity/is_available não vão no PATCH self.
    expect(Object.keys(payload).sort()).toEqual(
      ["organization_id", "schedule", "updated_at", "user_id"].sort(),
    );
    expect(payload).not.toHaveProperty("capacity");
    expect(payload).not.toHaveProperty("is_available");

    expect(audit).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "attendant.availability_changed",
        actorUserId: ANA,
        organizationId: ORG,
        resourceType: "attendant_availability",
        resourceId: ANA,
        metadata: expect.objectContaining({
          target_user_id: ANA,
          changed_by_self: true,
          fields_changed: ["schedule"],
        }),
      }),
    );
  });

  it("agent tentando alterar OUTRO user_id recebe 403 sem escrita nem audit", async () => {
    sessao("agent");

    const res = await chamarPATCH(BRUNO, { schedule: SCHEDULE });
    expect(res.status).toBe(403);
    expect(escritas).toHaveLength(0);
    expect(audit).not.toHaveBeenCalled();
  });

  it("viewer é barrado pelo requireRole sem escrita", async () => {
    sessao("viewer");

    const res = await chamarPATCH(ANA, { schedule: SCHEDULE });
    expect(res.status).toBe(403);
    expect(escritas).toHaveLength(0);
    expect(audit).not.toHaveBeenCalled();
  });

  it("manager altera terceiro membro da org → 200, org do activeOrg (ignora body) e audit", async () => {
    sessao("manager");
    membros = [{ user_id: BRUNO }];

    const res = await chamarPATCH(BRUNO, {
      schedule: SCHEDULE,
      organization_id: "org-falsa-do-body",
    });
    expect(res.status).toBe(200);

    expect(escritas).toHaveLength(1);
    expect(escritas[0]).toMatchObject({
      organization_id: ORG,
      user_id: BRUNO,
      schedule: SCHEDULE,
    });
    expect(escritas[0]?.organization_id).not.toBe("org-falsa-do-body");
    expect(escritas[0]).not.toHaveProperty("capacity");
    expect(escritas[0]).not.toHaveProperty("is_available");

    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "attendant.availability_changed",
        actorUserId: ANA,
        organizationId: ORG,
        resourceId: BRUNO,
        metadata: expect.objectContaining({
          target_user_id: BRUNO,
          changed_by_self: false,
          fields_changed: ["schedule"],
        }),
      }),
    );
  });

  it("manager não grava para user_id fora da org (404 sem escrita)", async () => {
    sessao("manager");
    membros = [];

    const res = await chamarPATCH(BRUNO, { schedule: SCHEDULE });
    expect(res.status).toBe(404);
    expect(escritas).toHaveLength(0);
    expect(audit).not.toHaveBeenCalled();
  });
});
