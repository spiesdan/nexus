/**
 * Gerência Fase 1 no BFF de membros: o dono não é rebaixado (conflito), mas
 * um no-op (papel já igual ao pedido) não é rebaixamento e não vira conflito.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import { alterarPapelMembroBff, type PapelBff } from "@/lib/expedicao-bff/membros";
import { createAdminClient } from "@/lib/supabase/admin";
import { audit } from "@/lib/audit";
import type { SessaoSsoValidada } from "@/lib/expedicao-bff/sessao";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const ADM_ID = "11111111-1111-4111-8111-111111111111";
const ALVO_ID = "33333333-3333-4333-8333-333333333333";

const sessao: SessaoSsoValidada = {
  id: "55555555-5555-4555-8555-555555555555",
  organizationId: ORG_ID,
  userId: ADM_ID,
  papel: "manager",
  companyUuid: "66666666-6666-4666-8666-666666666666",
  scope: ["expedicao:manage"],
  expiraEm: "2099-01-01T00:00:00.000Z",
  jti: "77777777-7777-4777-8777-777777777777",
};

function stub(opts: { alvoRole: string; ownerUserId: string | null }) {
  const updates: Array<Record<string, unknown>> = [];
  const from = (table: string) => {
    if (table === "organizations") {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: () =>
              Promise.resolve({ data: { owner_user_id: opts.ownerUserId }, error: null }),
          }),
        }),
      };
    }
    if (table !== "user_organizations") throw new Error(`unexpected table ${table}`);
    return {
      select: (_cols: string, args?: { count?: string; head?: boolean }) => {
        if (args?.count) {
          const chain = {
            eq: () => chain,
            is: () => Promise.resolve({ count: 2, error: null }),
          };
          return chain;
        }
        let ultimoValor = "";
        const chain = {
          eq: (_col: string, val: string) => {
            ultimoValor = val;
            return chain;
          },
          maybeSingle: () =>
            Promise.resolve({
              data:
                ultimoValor === ALVO_ID
                  ? {
                      id: "44444444-4444-4444-8444-444444444444",
                      user_id: ALVO_ID,
                      role: opts.alvoRole,
                      revoked_at: null,
                    }
                  : { id: "88888888-8888-4888-8888-888888888888", role: "admin", revoked_at: null },
              error: null,
            }),
        };
        return chain;
      },
      update: (values: Record<string, unknown>) => ({
        eq: () => {
          updates.push(values);
          return {
            eq: () => Promise.resolve({ error: null }),
          };
        },
      }),
    };
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  vi.mocked(createAdminClient).mockReturnValue({ from } as any);
  return { updates };
}

beforeEach(() => vi.clearAllMocks());

describe("alterarPapelMembroBff — dono da organização", () => {
  it("dono admin tentando virar manager → conflito_org_owner sem update", async () => {
    const { updates } = stub({ alvoRole: "admin", ownerUserId: ALVO_ID });
    const r = await alterarPapelMembroBff({
      sessao,
      alvoUserId: ALVO_ID,
      novoPapel: "manager",
      requestId: "req-1",
    });
    expect(r).toBe("conflito_org_owner");
    expect(updates).toHaveLength(0);
  });

  it("no-op (papel já igual ao pedido) não é tratado como conflito", async () => {
    const { updates } = stub({ alvoRole: "manager", ownerUserId: ALVO_ID });
    const papel: PapelBff = "manager";
    const r = await alterarPapelMembroBff({
      sessao,
      alvoUserId: ALVO_ID,
      novoPapel: papel,
      requestId: "req-2",
    });
    expect(r).toEqual({ user_id: ALVO_ID, papel: "manager" });
    expect(updates).toHaveLength(1);
    expect(audit).toHaveBeenCalled();
  });
});
