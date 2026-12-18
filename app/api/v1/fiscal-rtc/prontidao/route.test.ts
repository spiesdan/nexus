import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { carregarProntidaoRtc } from "@/lib/fiscal/rtc-prontidao-servidor";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/fiscal/rtc-prontidao-servidor", () => ({ carregarProntidaoRtc: vi.fn() }));

import { GET } from "./route";

const ORG = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: USER, is_platform_admin: false },
    org: { orgId: ORG, name: "Org", role: "viewer" },
  } as never);
  const config = {
    rtc_modo: "simples",
    rtc_cativsn: "01",
    rtc_cst: "000",
    rtc_cclass_trib: "000001",
    rtc_p_ibs_uf: null,
    rtc_p_ibs_mun: null,
    rtc_p_cbs: null,
    crt: "1",
    uf: "SC",
  };
  const filtros: [string, unknown][] = [];
  const q: Record<string, unknown> = {};
  q.select = () => q;
  q.eq = (col: string, val: unknown) => {
    filtros.push([col, val]);
    return q;
  };
  q.maybeSingle = async () => ({ data: config, error: null });
  vi.mocked(createClient).mockResolvedValue({ from: () => q } as never);
  vi.mocked(carregarProntidaoRtc).mockResolvedValue({
    ok: true,
    competencia_alvo: "2027-01-01",
    rtc_configurado: true,
    modo: "simples",
    pendencias_org: [],
    aliquota: { competencia: "2027-01-01", necessaria: true, presente: true, p_ibs_sn: 0.0161, p_cbs_sn: 1.4487 },
    produtos_ativos: 0,
    produtos_pendentes: [],
    avisos: [],
  });
});

describe("GET /fiscal-rtc/prontidao", () => {
  it("viewer recebe o checklist da própria org e o loader recebe o orgId autenticado", async () => {
    const res = await GET(new NextRequest("http://x/api/v1/fiscal-rtc/prontidao"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { ok: boolean; competencia_alvo: string } };
    expect(body.data).toMatchObject({ ok: true, competencia_alvo: "2027-01-01" });
    expect(carregarProntidaoRtc).toHaveBeenCalledWith(
      expect.anything(),
      ORG,
      expect.objectContaining({ rtc_modo: "simples", rtc_cativsn: "01", crt: "1", uf: "SC" }),
    );
    expect(requireRole).toHaveBeenCalledWith("viewer", expect.objectContaining({ requestId: expect.any(String) }));
  });
});
