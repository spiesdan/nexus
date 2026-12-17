/**
 * API da checagem Google Maps por destino da carga (0388).
 *
 * Trava o contrato: leitura mostra gate + destinos + status; escrita registra
 * com audit, atualiza com CAS em `versao` (409 sem a versão lida ou com versão
 * velha), exige justificativa em `sem_ficha_google` e só aceita destino que
 * pertence à carga.
 */
import { NextRequest, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG = "22222222-2222-4222-8222-222222222222";
const CARGA = "33333333-3333-4333-8333-333333333333";
const SO1 = "44444444-4444-4444-8444-444444444444";
const DEST1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const DEST2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

/** Evidência real completa de `confirmado` (regra 17/12/2026). */
const EVIDENCIA_CONFIRMADA = {
  empresa_consultada: "Empresa X",
  endereco_consultado: "Rua A, 10",
  resultado_nome: "Empresa X Ltda",
  latitude_google: -26.1,
  longitude_google: -50.3,
  fonte: "Google Maps (navegador)",
  url_ref: "https://www.google.com/maps/place/...",
  evidencia_path: "Shared/nexus-expedicao/check-google/88/empresa-x.png",
  evidencia_sha256: "A".repeat(64),
  checked_at: "2026-12-17T17:00:00.000Z",
  checked_by: "operador",
};

interface Caixa {
  pedidos: { id: string; destination_id: string | null }[];
  checks: Record<string, unknown>[];
  ops: { tabela: string; op: string; dados?: unknown }[];
  ultimosFiltrosUpdate: [string, unknown][];
  seq: number;
}

function banco(state: Caixa) {
  const from = (tabela: string) => {
    let op = "select";
    const filtros: [string, unknown][] = [];
    let insertRow: Record<string, unknown> | null = null;
    let updateDados: Record<string, unknown> | null = null;
    const match = (row: Record<string, unknown>) =>
      filtros.every(([col, val]) => {
        if (Array.isArray(val)) return val.includes(row[col]);
        return row[col] === val;
      });
    const q: Record<string, unknown> = {};
    q.select = () => q;
    q.eq = (col: string, val: unknown) => {
      filtros.push([col, val]);
      return q;
    };
    q.in = (col: string, vals: unknown[]) => {
      filtros.push([col, vals]);
      return q;
    };
    q.order = () => q;
    q.insert = (dados: Record<string, unknown>) => {
      op = "insert";
      state.ops.push({ tabela, op, dados });
      insertRow = {
        id: `chk-${++state.seq}`,
        criado_em: "2026-12-16T12:00:00Z",
        atualizado_em: "2026-12-16T12:00:00Z",
        ...dados,
      };
      state.checks.push(insertRow);
      return q;
    };
    q.update = (dados: Record<string, unknown>) => {
      op = "update";
      updateDados = dados;
      state.ops.push({ tabela, op, dados });
      return q;
    };
    q.single = () => Promise.resolve({ data: insertRow, error: null });
    q.maybeSingle = () => {
      if (op === "update") {
        state.ultimosFiltrosUpdate = [...filtros];
        const indice = state.checks.findIndex(match);
        if (indice < 0) return Promise.resolve({ data: null, error: null });
        const atualizado = { ...state.checks[indice], ...updateDados };
        state.checks[indice] = atualizado;
        return Promise.resolve({ data: { ...atualizado }, error: null });
      }
      if (tabela === "shipments") return Promise.resolve({ data: { id: CARGA }, error: null });
      const alvo = state.checks.find(match) ?? null;
      return Promise.resolve({ data: alvo ? { ...alvo } : null, error: null });
    };
    q.then = (ok: (v: unknown) => unknown, err?: (e: unknown) => unknown) => {
      let data: unknown = [];
      if (tabela === "shipment_orders") data = state.pedidos;
      else if (tabela === "shipment_destinations") {
        data = [{ id: DEST1, endereco: "Rua A, 10", numero: "10", bairro: "Centro", cidade: "Mafra", uf: "SC" }];
      } else if (tabela === "shipment_destination_google_checks") {
        data = state.checks.filter(match);
      }
      return Promise.resolve({ data, error: null }).then(ok, err);
    };
    return q;
  };
  return { from };
}

function estado(): Caixa {
  return {
    pedidos: [{ id: SO1, destination_id: DEST1 }],
    checks: [],
    ops: [],
    ultimosFiltrosUpdate: [],
    seq: 0,
  };
}

function req(body?: unknown): NextRequest {
  return new NextRequest(`http://localhost/api/v1/shipments/${CARGA}/google-checks`, {
    method: body === undefined ? "GET" : "POST",
    ...(body !== undefined
      ? { body: JSON.stringify(body), headers: { "content-type": "application/json" } }
      : {}),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "u1" },
    org: { orgId: ORG, role: "agent" },
  } as never);
});

async function chamar(metodo: "GET" | "POST", state: Caixa, body?: unknown) {
  vi.mocked(createClient).mockResolvedValue(banco(state) as never);
  const mod = await import("./route");
  const request = req(body);
  return metodo === "GET"
    ? mod.GET(request, { params: Promise.resolve({ id: CARGA }) })
    : mod.POST(request, { params: Promise.resolve({ id: CARGA }) });
}

describe("GET /shipments/[id]/google-checks", () => {
  it("mostra gate bloqueado, destino pendente e endereço", async () => {
    const state = estado();
    const res = await chamar("GET", state);
    expect(res.status).toBe(200);
    const corpo = (await res.json()) as {
      data: {
        gate: { liberado: boolean; total: number; bloqueios: unknown[] };
        destinos: { destination_id: string; status: string; bloqueado: boolean; motivo: string; endereco: string | null }[];
      };
    };
    expect(corpo.data.gate.liberado).toBe(false);
    expect(corpo.data.gate.total).toBe(1);
    expect(corpo.data.gate.bloqueios).toHaveLength(1);
    expect(corpo.data.destinos[0]).toMatchObject({
      destination_id: DEST1,
      status: "pendente",
      bloqueado: true,
      motivo: "sem_checagem",
      endereco: "Rua A, 10",
    });
  });

  it("mostra destino confirmado liberando o gate", async () => {
    const state = estado();
    state.checks.push({
      id: "c1",
      organization_id: ORG,
      shipment_id: CARGA,
      destination_id: DEST1,
      status: "confirmado",
      justificativa_excecao: null,
      versao: 1,
      ...EVIDENCIA_CONFIRMADA,
    });
    const res = await chamar("GET", state);
    const corpo = (await res.json()) as {
      data: { gate: { liberado: boolean }; destinos: { status: string; bloqueado: boolean }[] };
    };
    expect(corpo.data.gate.liberado).toBe(true);
    expect(corpo.data.destinos[0]?.status).toBe("confirmado");
    expect(corpo.data.destinos[0]?.bloqueado).toBe(false);
  });

  it("mostra destino confirmado sem evidência BLOQUEADO (fail-closed)", async () => {
    const state = estado();
    state.checks.push({
      id: "c1",
      organization_id: ORG,
      shipment_id: CARGA,
      destination_id: DEST1,
      status: "confirmado",
      justificativa_excecao: null,
      versao: 1,
    });
    const res = await chamar("GET", state);
    const corpo = (await res.json()) as {
      data: {
        gate: { liberado: boolean; bloqueios: { motivo: string }[] };
        destinos: { status: string; bloqueado: boolean; motivo: string }[];
      };
    };
    expect(corpo.data.gate.liberado).toBe(false);
    expect(corpo.data.gate.bloqueios[0]?.motivo).toBe("sem_evidencia");
    expect(corpo.data.destinos[0]).toMatchObject({
      status: "confirmado",
      bloqueado: true,
      motivo: "sem_evidencia",
    });
  });
});

describe("POST /shipments/[id]/google-checks", () => {
  it("registra checagem confirmada com versao 1, evidência completa e audit", async () => {
    const state = estado();
    const res = await chamar("POST", state, {
      checks: [
        {
          destination_id: DEST1,
          status: "confirmado",
          ...EVIDENCIA_CONFIRMADA,
        },
      ],
    });
    expect(res.status).toBe(200);
    const corpo = (await res.json()) as {
      data: { checks: { status: string; versao: number; checked_by: string; evidencia_sha256: string }[]; gate: { liberado: boolean } };
    };
    expect(corpo.data.checks[0]).toMatchObject({
      status: "confirmado",
      versao: 1,
      checked_by: "operador",
      evidencia_sha256: "a".repeat(64),
    });
    expect(corpo.data.gate.liberado).toBe(true);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "shipment.google_check.registrado",
        resourceType: "shipment_destination_google_checks",
        metadata: expect.objectContaining({ destination_id: DEST1, status: "confirmado", versao: 1 }),
      }),
    );
  });

  it("confirmado sem URL/resultado/evidência é 422 e não grava", async () => {
    const state = estado();
    const res = await chamar("POST", state, {
      checks: [{ destination_id: DEST1, status: "confirmado" }],
    });
    expect(res.status).toBe(422);
    expect(state.checks).toHaveLength(0);
    expect(state.ops).toHaveLength(0);
    expect(audit).not.toHaveBeenCalled();
  });

  it("confirmado sem evidencia_path também é 422", async () => {
    const state = estado();
    const semPath = { ...EVIDENCIA_CONFIRMADA } as Record<string, unknown>;
    delete semPath.evidencia_path;
    const res = await chamar("POST", state, {
      checks: [{ destination_id: DEST1, status: "confirmado", ...semPath }],
    });
    expect(res.status).toBe(422);
    expect(state.checks).toHaveLength(0);
    expect(audit).not.toHaveBeenCalled();
  });

  it("confirmado com fonte contendo URL dispensa url_ref", async () => {
    const state = estado();
    const { url_ref: _url, ...semUrl } = EVIDENCIA_CONFIRMADA;
    const res = await chamar("POST", state, {
      checks: [
        {
          destination_id: DEST1,
          status: "confirmado",
          ...semUrl,
          fonte: "Google Maps https://www.google.com/maps/place/empresa-x",
        },
      ],
    });
    expect(res.status).toBe(200);
  });

  it("sem_ficha_google sem justificativa é 422 e não grava", async () => {
    const state = estado();
    const res = await chamar("POST", state, {
      checks: [{ destination_id: DEST1, status: "sem_ficha_google" }],
    });
    expect(res.status).toBe(422);
    expect(state.checks).toHaveLength(0);
    expect(audit).not.toHaveBeenCalled();
  });

  it("atualização sem a versão atual responde 409 e não sobrescreve", async () => {
    const state = estado();
    state.checks.push({
      id: "c1",
      organization_id: ORG,
      shipment_id: CARGA,
      destination_id: DEST1,
      status: "pendente",
      versao: 2,
      justificativa_excecao: null,
    });
    const res = await chamar("POST", state, {
      checks: [{ destination_id: DEST1, status: "confirmado", ...EVIDENCIA_CONFIRMADA }],
    });
    expect(res.status).toBe(409);
    const corpo = (await res.json()) as {
      error: { code: string; details: { destination_id: string; versao_atual: number } };
    };
    expect(corpo.error.code).toBe("state_conflict");
    expect(corpo.error.details).toMatchObject({ destination_id: DEST1, versao_atual: 2 });
    expect(state.checks[0]).toMatchObject({ status: "pendente", versao: 2 });
    expect(state.ops).toHaveLength(0);
    expect(audit).not.toHaveBeenCalled();
  });

  it("atualização com a versão atual grava versao+1, usa CAS no filtro e audita", async () => {
    const state = estado();
    state.checks.push({
      id: "c1",
      organization_id: ORG,
      shipment_id: CARGA,
      destination_id: DEST1,
      status: "pendente",
      versao: 2,
      justificativa_excecao: null,
    });
    const res = await chamar("POST", state, {
      checks: [
        {
          destination_id: DEST1,
          status: "sem_ficha_google",
          justificativa_excecao: "Empresa não possui ficha no Google Maps",
          versao: 2,
        },
      ],
    });
    expect(res.status).toBe(200);
    const corpo = (await res.json()) as {
      data: { checks: { status: string; versao: number }[]; gate: { liberado: boolean } };
    };
    expect(corpo.data.checks[0]).toMatchObject({ status: "sem_ficha_google", versao: 3 });
    expect(corpo.data.gate.liberado).toBe(true);
    expect(state.ultimosFiltrosUpdate).toContainEqual(["versao", 2]);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "shipment.google_check.atualizado",
        metadata: expect.objectContaining({
          status_antes: "pendente",
          status_depois: "sem_ficha_google",
          versao_antes: 2,
          versao_depois: 3,
        }),
      }),
    );
  });

  it("viewer não registra checagem: POST exige agent", async () => {
    const state = estado();
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: NextResponse.json({ error: { code: "forbidden_role" } }, { status: 403 }),
    } as never);
    const res = await chamar("POST", state, {
      checks: [{ destination_id: DEST1, status: "confirmado" }],
    });
    expect(res.status).toBe(403);
    expect(state.checks).toHaveLength(0);
    expect(audit).not.toHaveBeenCalled();
  });

  it("destino de outra carga é 422", async () => {
    const state = estado();
    const res = await chamar("POST", state, {
      checks: [{ destination_id: DEST2, status: "confirmado", ...EVIDENCIA_CONFIRMADA }],
    });
    expect(res.status).toBe(422);
    const corpo = (await res.json()) as {
      error: { details: { destinos_invalidos: string[] } };
    };
    expect(corpo.error.details.destinos_invalidos).toEqual([DEST2]);
    expect(state.checks).toHaveLength(0);
  });
});
