import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

import { PUT } from "./route";

const ORG = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";

type Estado = {
  antes: Record<string, unknown> | null;
  produtos: Record<string, unknown>[];
  aliquota: Record<string, unknown> | null;
  upsertPayload: Record<string, unknown> | null;
  upsertChamado: number;
  consultas: string[];
};

function fakeAdmin(estado: Estado) {
  const cadeia = (tabela: string) => {
    const q: Record<string, unknown> = {};
    q.select = () => q;
    q.eq = (col: string, val: unknown) => {
      estado.consultas.push(`${tabela}.${col}=${String(val)}`);
      return q;
    };
    q.order = () => q;
    q.maybeSingle = async () => {
      if (tabela === "fiscal_settings") return { data: estado.antes, error: null };
      if (tabela === "organizations") return { data: { timezone: "America/Sao_Paulo" }, error: null };
      if (tabela === "fiscal_rtc_aliquotas_sn") return { data: estado.aliquota, error: null };
      return { data: null, error: null };
    };
    q.then = (resolve: (v: unknown) => unknown) =>
      Promise.resolve({
        data: tabela === "catalog_products" ? estado.produtos : null,
        error: null,
      }).then(resolve);
    return q;
  };
  return { from: (tabela: string) => cadeia(tabela) };
}

function fakeSession(estado: Estado) {
  const cadeia = (tabela: string) => {
    let payload: unknown = null;
    const q: Record<string, unknown> = {};
    q.select = () => q;
    q.single = async () => ({
      data: { ...(estado.antes ?? {}), ...(payload as Record<string, unknown>) },
      error: null,
    });
    q.upsert = (p: unknown) => {
      payload = p;
      estado.upsertPayload = p as Record<string, unknown>;
      estado.upsertChamado++;
      estado.consultas.push(`${tabela}.upsert`);
      return q;
    };
    return q;
  };
  return { from: (tabela: string) => cadeia(tabela) };
}

function req(body: unknown): NextRequest {
  return new NextRequest("http://x/api/v1/fiscal-settings", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const RTC_SALVO = {
  rtc_modo: "simples",
  rtc_cativsn: "01",
  rtc_cst: "000",
  rtc_cclass_trib: "000001",
  rtc_p_ibs_uf: null,
  rtc_p_ibs_mun: null,
  rtc_p_cbs: null,
};

let estado: Estado;

beforeEach(() => {
  vi.clearAllMocks();
  estado = {
    antes: {
      certificado_path: "cert.pfx",
      entrada_ativa: false,
      frequencia_minutos: 60,
      manifestacao_automatica: false,
      proximo_numero: 10,
      crt: "1",
      uf: "SC",
      ...RTC_SALVO,
    },
    produtos: [],
    aliquota: { p_ibs_sn: 0.0161, p_cbs_sn: 1.4487 },
    upsertPayload: null,
    upsertChamado: 0,
    consultas: [],
  };
  vi.mocked(createAdminClient).mockReturnValue(fakeAdmin(estado) as never);
  vi.mocked(createClient).mockResolvedValue(fakeSession(estado) as never);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: USER, is_platform_admin: false },
    org: { orgId: ORG, name: "Org", role: "manager" },
  } as never);
});

describe("PUT /fiscal-settings — RTC/IBS-CBS", () => {
  it("PUT de cliente antigo (sem campos rtc) NÃO zera o RTC salvo", async () => {
    const res = await PUT(req({ serie: "2" }));
    expect(res.status).toBe(200);
    expect(estado.upsertChamado).toBe(1);
    expect(estado.upsertPayload).toMatchObject({
      organization_id: ORG,
      serie: "2",
      ...RTC_SALVO,
      certificado_path: "cert.pfx",
      crt: "1",
    });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "fiscal_settings.updated", organizationId: ORG }),
    );
  });

  it("null explícito limpa o RTC (desliga) sem rodar prontidão e grava", async () => {
    const res = await PUT(
      req({
        rtc_modo: null,
        rtc_cativsn: null,
        rtc_cst: null,
        rtc_cclass_trib: null,
        rtc_p_ibs_uf: null,
        rtc_p_ibs_mun: null,
        rtc_p_cbs: null,
      }),
    );
    expect(res.status).toBe(200);
    expect(estado.upsertPayload).toMatchObject({
      rtc_modo: null,
      rtc_cativsn: null,
      rtc_cst: null,
      rtc_cclass_trib: null,
      rtc_p_ibs_uf: null,
      rtc_p_ibs_mun: null,
      rtc_p_cbs: null,
    });
    expect(estado.consultas.some((c) => c.startsWith("catalog_products."))).toBe(false);
  });

  it("configuração incompleta: 422 por campo e SEM upsert", async () => {
    estado.antes = {
      ...(estado.antes as Record<string, unknown>),
      rtc_modo: null,
      rtc_cativsn: null,
      rtc_cst: null,
      rtc_cclass_trib: null,
    };
    const semCativsn = await PUT(
      req({ rtc_modo: "simples", rtc_cst: "000", rtc_cclass_trib: "000001" }),
    );
    expect(semCativsn.status).toBe(422);
    const body1 = (await semCativsn.json()) as { error: { code: string; details: Record<string, string[]> } };
    expect(body1.error.code).toBe("validation_failed");
    expect(body1.error.details.rtc_cativsn?.[0]).toMatch(/cAtivSN/);
    expect(estado.upsertChamado).toBe(0);
    expect(audit).not.toHaveBeenCalled();

    const regularSemAliquota = await PUT(
      req({ rtc_modo: "regular", rtc_cst: "000", rtc_cclass_trib: "000001", rtc_cativsn: "01" }),
    );
    expect(regularSemAliquota.status).toBe(422);
    const body2 = (await regularSemAliquota.json()) as { error: { details: Record<string, string[]> } };
    expect(body2.error.details.rtc_p_ibs_uf?.[0]).toMatch(/alíquota/);
    expect(estado.upsertChamado).toBe(0);
  });

  it("cAtivSN 05–14 e 90+000001: 422 por campo, sem gravar", async () => {
    estado.antes = { ...(estado.antes as Record<string, unknown>), rtc_modo: null, rtc_cativsn: null, rtc_cst: null, rtc_cclass_trib: null };
    const servico = await PUT(
      req({ rtc_modo: "simples", rtc_cativsn: "10", rtc_cst: "000", rtc_cclass_trib: "000001" }),
    );
    expect(servico.status).toBe(422);
    expect(estado.upsertChamado).toBe(0);

    const noventa = await PUT(
      req({ rtc_modo: "simples", rtc_cativsn: "90", rtc_cst: "000", rtc_cclass_trib: "000001" }),
    );
    expect(noventa.status).toBe(422);
    const body = (await noventa.json()) as { error: { details: Record<string, string[]> } };
    expect(body.error.details.rtc_cativsn?.join(" ")).toMatch(/cAtivSN 90/);
    expect(estado.upsertChamado).toBe(0);
  });

  it("prontidão bloqueia ativação com produto pendente ou alíquota ausente (422 com detalhes, sem gravar)", async () => {
    estado.produtos = [
      {
        id: "p1",
        codigo: "P1",
        nome: "Produto",
        ncm: "12345678",
        cst_ibscbs: "200",
        cclass_trib: "000001",
        cativsn: null,
      },
    ];
    const prodPendente = await PUT(req({ rtc_modo: "simples" }));
    expect(prodPendente.status).toBe(422);
    const body1 = (await prodPendente.json()) as {
      error: { details: { prontidao: { ok: boolean; produtos_pendentes: unknown[] } } };
    };
    expect(body1.error.details.prontidao.ok).toBe(false);
    expect(body1.error.details.prontidao.produtos_pendentes).toHaveLength(1);
    expect(estado.upsertChamado).toBe(0);

    estado.produtos = [];
    estado.aliquota = null;
    const semAliquota = await PUT(req({ rtc_modo: "simples" }));
    expect(semAliquota.status).toBe(422);
    const body2 = (await semAliquota.json()) as {
      error: { details: { prontidao: { pendencias_org: { campo: string }[] } } };
    };
    expect(body2.error.details.prontidao.pendencias_org.some((p) => p.campo === "aliquota")).toBe(true);
    expect(estado.upsertChamado).toBe(0);
  });

  it("ativação do Simples exige CRT 1; CRT 2/3 recusa com mensagem clara", async () => {
    const res = await PUT(req({ rtc_modo: "simples", crt: "3" }));
    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { details: Record<string, string[]> } };
    expect(body.error.details.crt?.join(" ")).toMatch(/CRT 1/);
    expect(estado.upsertChamado).toBe(0);

    // Mesmo sem mandar crt no corpo, o valor salvo (3) manda na validação.
    estado.antes = { ...(estado.antes as Record<string, unknown>), crt: "3" };
    const salvo = await PUT(req({ rtc_modo: "simples" }));
    expect(salvo.status).toBe(422);
    expect(estado.upsertChamado).toBe(0);
  });

  it("RTC completo e pronto grava os campos rtc_* e audita", async () => {
    estado.antes = { ...(estado.antes as Record<string, unknown>), rtc_modo: null, rtc_cativsn: null, rtc_cst: null, rtc_cclass_trib: null };
    const res = await PUT(
      req({
        rtc_modo: "simples",
        rtc_cativsn: "01",
        rtc_cst: "000",
        rtc_cclass_trib: "000001",
        rtc_p_ibs_uf: null,
        rtc_p_ibs_mun: null,
        rtc_p_cbs: null,
      }),
    );
    expect(res.status).toBe(200);
    expect(estado.upsertPayload).toMatchObject({
      organization_id: ORG,
      ...RTC_SALVO,
    });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "fiscal_settings.updated", organizationId: ORG, actorUserId: USER }),
    );
  });
});
