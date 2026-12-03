import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { audit } from "@/lib/audit";

import { GET, POST } from "./route";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTATO = "22222222-2222-4222-8222-222222222222";
const ATIVIDADE = {
  id: "33333333-3333-4333-8333-333333333333",
  contact_id: CONTATO,
  tipo: "ligacao",
  resultado: "retorno",
  observacao: null,
  ocorrida_em: "2026-12-03T12:00:00.000Z",
};

type Chamada = { tabela: string; op: string; args: unknown[] };

function fake(opts: { contatoDaLoja: boolean }) {
  const chamadas: Chamada[] = [];
  const cliente = {
    from(tabela: string) {
      const q: Record<string, unknown> = {};
      let op = "select";
      q.select = () => q;
      q.eq = () => q;
      q.in = () => q;
      q.order = () => q;
      q.limit = () => q;
      q.maybeSingle = () =>
        Promise.resolve({
          data: tabela === "contacts" && opts.contatoDaLoja ? { id: CONTATO } : null,
          error: null,
        });
      q.insert = (valor: unknown) => {
        op = "insert";
        chamadas.push({ tabela, op, args: [valor] });
        return q;
      };
      q.single = () => Promise.resolve({ data: tabela === "contacts" ? null : ATIVIDADE, error: null });
      q.then = (resolve: (r: { data: unknown; error: null }) => unknown) =>
        resolve({ data: tabela === "contacts" ? [] : [ATIVIDADE], error: null });
      return q;
    },
  };
  return { cliente: cliente as never, chamadas };
}

function req(method: string, body?: unknown, url = "http://localhost/api/v1/atividades") {
  return new NextRequest(url, {
    method,
    headers: { "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

beforeEach(() => {
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    org: { orgId: ORG },
    user: { id: "u-1" },
  } as never);
  vi.mocked(audit).mockResolvedValue(undefined as never);
});

describe("GET /api/v1/atividades", () => {
  it("viewer lê e o filtro por contato é aplicado na consulta", async () => {
    const { cliente } = fake({ contatoDaLoja: true });
    vi.mocked(createClient).mockResolvedValue(cliente);
    const res = await GET(req("GET", undefined, `http://localhost/api/v1/atividades?contact_id=${CONTATO}`));
    expect(res.status).toBe(200);
    expect(requireRole).toHaveBeenCalledWith("viewer", expect.objectContaining({ resource: "commercial_activities" }));
  });
});

describe("POST /api/v1/atividades", () => {
  it("agent grava atividade de contato da própria organização", async () => {
    const { cliente, chamadas } = fake({ contatoDaLoja: true });
    vi.mocked(createClient).mockResolvedValue(cliente);
    const res = await POST(req("POST", { contact_id: CONTATO, tipo: "ligacao", resultado: "retorno" }));
    expect(res.status).toBe(200);
    const insert = chamadas.find((c) => c.tabela === "commercial_activities" && c.op === "insert");
    expect(insert?.args[0]).toMatchObject({ organization_id: ORG, contact_id: CONTATO });
    expect(audit).toHaveBeenCalled();
  });

  it("recusa contato de outra organização sem gravar", async () => {
    const { cliente, chamadas } = fake({ contatoDaLoja: false });
    vi.mocked(createClient).mockResolvedValue(cliente);
    const res = await POST(req("POST", { contact_id: CONTATO, tipo: "ligacao" }));
    expect(res.status).toBe(422);
    const corpo = (await res.json()) as { error: { code: string } };
    expect(corpo.error.code).toBe("invalid_contact");
    expect(chamadas.some((c) => c.op === "insert")).toBe(false);
  });

  it("aceita atividade sem contato", async () => {
    const { cliente } = fake({ contatoDaLoja: false });
    vi.mocked(createClient).mockResolvedValue(cliente);
    const res = await POST(req("POST", { tipo: "outro" }));
    expect(res.status).toBe(200);
  });
});
