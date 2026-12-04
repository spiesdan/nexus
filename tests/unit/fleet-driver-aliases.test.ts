import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { audit } from "@/lib/audit";
import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { ROLE_RANK, type AuthUser, type Role } from "@/lib/auth/types";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

const ORG = "22222222-2222-4222-8222-222222222222";
const USER = "11111111-1111-4111-8111-111111111111";
const DRIVER = "44444444-4444-4444-8444-444444444444";
const ALIAS = "55555555-5555-4555-8555-555555555555";

interface Resposta {
  data?: unknown;
  error?: { code?: string } | null;
}
interface Chamada {
  tabela: string;
  op: string;
  payload?: unknown;
}

function banco(respostas: Record<string, Resposta>) {
  const chamadas: Chamada[] = [];
  const resposta = (tabela: string, op: string) =>
    respostas[`${tabela}:${op}`] ?? respostas[tabela] ?? { data: null, error: null };

  const from = (tabela: string) => {
    let op = "";
    let payload: unknown;
    const b = {
      select() {
        if (!op) op = "select";
        return b;
      },
      insert(p: unknown) {
        op = "insert";
        payload = p;
        return b;
      },
      upsert(p: unknown) {
        op = "upsert";
        payload = p;
        return b;
      },
      delete() {
        op = "delete";
        return b;
      },
      eq() {
        return b;
      },
      order() {
        return b;
      },
      single() {
        chamadas.push({ tabela, op, payload });
        return Promise.resolve(resposta(tabela, op));
      },
      maybeSingle() {
        chamadas.push({ tabela, op, payload });
        return Promise.resolve(resposta(tabela, op));
      },
      then(ok: (v: unknown) => unknown) {
        chamadas.push({ tabela, op, payload });
        return Promise.resolve(resposta(tabela, op)).then(ok);
      },
    };
    return b;
  };

  return { client: { from, rpc: () => Promise.resolve({ data: [], error: null }) }, chamadas };
}

function sessao(papel: Role) {
  const user: AuthUser = {
    id: USER,
    email: "ana@example.com",
    full_name: "Ana",
    avatar_url: null,
    is_platform_admin: false,
    idioma: "pt-BR" as const,
    organizations: [{ organization_id: ORG, organization_name: "Org", role: papel }],
  };
  vi.mocked(requireRole).mockImplementation(async (min: Role) =>
    ROLE_RANK[papel] >= ROLE_RANK[min]
      ? { ok: true, user, org: { orgId: ORG, name: "Org", role: papel } }
      : { ok: false, response: fail("forbidden_role", "no.", 403, {}) },
  );
}

function req(corpo: unknown) {
  return new NextRequest("http://x/api/v1/fleet/driver-aliases", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(corpo),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  sessao("manager");
});

describe("POST /api/v1/fleet/driver-aliases", () => {
  it("vincular grava o alias com a chave normalizada e audita", async () => {
    const fake = banco({
      "fleet_drivers": { data: { id: DRIVER }, error: null },
      "fleet_driver_aliases:upsert": {
        data: {
          id: ALIAS,
          driver_id: DRIVER,
          grafia: "BILL",
          chave_normalizada: "bill",
          created_by: USER,
          created_at: "2026-12-04T12:00:00Z",
          updated_at: "2026-12-04T12:00:00Z",
        },
        error: null,
      },
    });
    vi.mocked(createClient).mockReturnValue(fake.client as never);

    const { POST } = await import("@/app/api/v1/fleet/driver-aliases/route");
    const res = await POST(req({ acao: "vincular", grafia: " BILL ", driver_id: DRIVER }));

    expect(res.status).toBe(200);
    const upsert = fake.chamadas.find((c) => c.op === "upsert");
    expect(upsert?.payload).toMatchObject({
      organization_id: ORG,
      driver_id: DRIVER,
      grafia: "BILL",
      chave_normalizada: "bill",
      created_by: USER,
    });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "fleet.driver_alias.linked" }),
    );
  });

  it("ignorar persiste driver_id nulo e audita", async () => {
    const fake = banco({
      "fleet_driver_aliases:upsert": {
        data: {
          id: ALIAS,
          driver_id: null,
          grafia: "canoinhas",
          chave_normalizada: "canoinhas",
          created_by: USER,
          created_at: "2026-12-04T12:00:00Z",
          updated_at: "2026-12-04T12:00:00Z",
        },
        error: null,
      },
    });
    vi.mocked(createClient).mockReturnValue(fake.client as never);

    const { POST } = await import("@/app/api/v1/fleet/driver-aliases/route");
    const res = await POST(req({ acao: "ignorar", grafia: "canoinhas" }));

    expect(res.status).toBe(200);
    expect(fake.chamadas.find((c) => c.op === "upsert")?.payload).toMatchObject({
      driver_id: null,
      chave_normalizada: "canoinhas",
    });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "fleet.driver_alias.ignored" }),
    );
  });

  it("criar motorista a partir da grafia usa o nome canônico e audita", async () => {
    const fake = banco({
      "fleet_drivers:insert": { data: { id: DRIVER }, error: null },
      "fleet_driver_aliases:upsert": {
        data: {
          id: ALIAS,
          driver_id: DRIVER,
          grafia: "GABRIEL -JB",
          chave_normalizada: "gabriel jb",
          created_by: USER,
          created_at: "2026-12-04T12:00:00Z",
          updated_at: "2026-12-04T12:00:00Z",
        },
        error: null,
      },
    });
    vi.mocked(createClient).mockReturnValue(fake.client as never);

    const { POST } = await import("@/app/api/v1/fleet/driver-aliases/route");
    const res = await POST(req({ acao: "criar_motorista", grafia: "GABRIEL -JB" }));

    expect(res.status).toBe(200);
    const insert = fake.chamadas.find((c) => c.tabela === "fleet_drivers" && c.op === "insert");
    expect(insert?.payload).toMatchObject({ nome: "GABRIEL -JB", organization_id: ORG });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "fleet.driver_alias.driver_created" }),
    );
  });

  it("motorista de outra organização é recusado (422), sem upsert", async () => {
    const fake = banco({ fleet_drivers: { data: null, error: null } });
    vi.mocked(createClient).mockReturnValue(fake.client as never);

    const { POST } = await import("@/app/api/v1/fleet/driver-aliases/route");
    const res = await POST(req({ acao: "vincular", grafia: "BILL", driver_id: DRIVER }));

    expect(res.status).toBe(422);
    expect(fake.chamadas.some((c) => c.op === "upsert")).toBe(false);
  });

  it("grafia sem letra/número é recusada antes do banco", async () => {
    const fake = banco({});
    vi.mocked(createClient).mockReturnValue(fake.client as never);

    const { POST } = await import("@/app/api/v1/fleet/driver-aliases/route");
    const res = await POST(req({ acao: "ignorar", grafia: "---" }));

    expect(res.status).toBe(422);
    expect(fake.chamadas).toHaveLength(0);
  });

  it("agent e viewer recebem 403", async () => {
    for (const papel of ["agent", "viewer"] as const) {
      sessao(papel);
      const fake = banco({});
      vi.mocked(createClient).mockReturnValue(fake.client as never);
      const { POST } = await import("@/app/api/v1/fleet/driver-aliases/route");
      const res = await POST(req({ acao: "ignorar", grafia: "BILL" }));
      expect(res.status).toBe(403);
      expect(fake.chamadas).toHaveLength(0);
    }
  });

  it("nunca escreve em shipments — o legado não é reescrito", async () => {
    const fake = banco({
      "fleet_drivers": { data: { id: DRIVER }, error: null },
      "fleet_driver_aliases:upsert": {
        data: {
          id: ALIAS,
          driver_id: DRIVER,
          grafia: "BILL",
          chave_normalizada: "bill",
          created_by: USER,
          created_at: "2026-12-04T12:00:00Z",
          updated_at: "2026-12-04T12:00:00Z",
        },
        error: null,
      },
    });
    vi.mocked(createClient).mockReturnValue(fake.client as never);

    const { POST } = await import("@/app/api/v1/fleet/driver-aliases/route");
    await POST(req({ acao: "vincular", grafia: "BILL", driver_id: DRIVER }));

    expect(fake.chamadas.some((c) => c.tabela === "shipments")).toBe(false);
  });
});
