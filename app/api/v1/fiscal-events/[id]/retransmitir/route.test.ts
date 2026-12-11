/**
 * A retransmissão de CC-e quando a configuração fiscal NÃO existe.
 *
 * O evento repetido que este teste impede é o defeito real do #1221: cada
 * clique gravava um `carta_correcao_resultado` novo na trilha append-only,
 * mesmo sem provedor para transmitir. A guarda é ANTES da idempotência — sem
 * emissor não há transmissão a reservar, e o clique duplo não pode deixar nem
 * linha em `idempotency_keys`, nem evento fiscal.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { carregarContextoSped, motivoDeNaoTransmitir } from "@/lib/fiscal/eventos";
import { reservarIdempotencia } from "@/lib/api/idempotencia";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { transmitirCartaRegistrada } from "@/lib/fiscal/transmissao";

import { POST } from "./route";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/api/idempotencia", () => ({
  hashDaRequisicao: vi.fn(() => "hash"),
  reservarIdempotencia: vi.fn(),
}));
vi.mock("@/lib/fiscal/eventos", () => ({
  carregarContextoSped: vi.fn(),
  motivoDeNaoTransmitir: vi.fn(),
  lerMensagemCarta: vi.fn(),
}));
vi.mock("@/lib/fiscal/trava-de-retransmissao", () => ({
  pegarTravaDeRetransmissao: vi.fn(),
}));
vi.mock("@/lib/fiscal/transmissao", () => ({
  transmitirCartaRegistrada: vi.fn(),
}));

const ORG = "22222222-2222-4222-8222-222222222222";
const USER = "11111111-1111-4111-8111-111111111111";
const EVENT = "44444444-4444-4444-8444-444444444444";
const INVOICE = "55555555-5555-4555-8555-555555555555";

interface Escrita {
  table: string;
  op: "insert" | "update" | "delete";
}

/** Dublê mínimo: a rota só LÊ até a guarda; qualquer escrita fica registrada. */
function fakeAdmin(evento: Record<string, unknown> | null) {
  const escritas: Escrita[] = [];

  function cadeia(table: string, op: "select" | Escrita["op"]) {
    const q = {
      select: () => q,
      eq: () => q,
      is: () => q,
      order: () => q,
      limit: () => q,
      maybeSingle: async () => ({ data: op === "select" ? evento : null, error: null }),
      single: async () => ({ data: null, error: null }),
      then: (resolve: (v: { data: unknown; error: unknown }) => unknown) =>
        Promise.resolve({ data: null, error: null }).then(resolve),
    };
    return q;
  }

  const client = {
    from: (table: string) => ({
      select: () => cadeia(table, "select"),
      insert: () => {
        escritas.push({ table, op: "insert" });
        return cadeia(table, "insert");
      },
      update: () => {
        escritas.push({ table, op: "update" });
        return cadeia(table, "update");
      },
      delete: () => {
        escritas.push({ table, op: "delete" });
        return cadeia(table, "delete");
      },
    }),
  };

  vi.mocked(createAdminClient).mockReturnValue(client as never);
  return { escritas };
}

function authOk(): void {
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: USER },
    org: { orgId: ORG, name: "Org", role: "agent" },
  } as never);
}

function evento(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: EVENT,
    invoice_id: INVOICE,
    tipo: "carta_correcao",
    status: "registrada_local",
    mensagem: "[1/20] correção de teste",
    protocolo: null,
    created_at: "2026-12-11T00:00:00.000Z",
    ...over,
  };
}

const ctx = () => ({ params: Promise.resolve({ id: EVENT }) });
const req = (chave: string) =>
  new NextRequest(`http://localhost/api/v1/fiscal-events/${EVENT}/retransmitir`, {
    method: "POST",
    headers: { "Idempotency-Key": chave },
  });

describe("POST /fiscal-events/[id]/retransmitir sem configuração fiscal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authOk();
    vi.mocked(carregarContextoSped).mockResolvedValue(null);
    vi.mocked(motivoDeNaoTransmitir).mockReturnValue(null);
  });

  it("clique duplo responde 422 e não reserva chave nem escreve na trilha", async () => {
    const db = fakeAdmin(evento());

    const primeira = await POST(req("clique-1"), ctx());
    const segunda = await POST(req("clique-2"), ctx());

    for (const resposta of [primeira, segunda]) {
      expect(resposta.status).toBe(422);
      const corpo = (await resposta.json()) as { error?: { code?: string; message?: string } };
      expect(corpo.error?.code).toBe("fiscal_nao_configurado");
      expect(corpo.error?.message).toContain("Sem configuração fiscal");
    }

    expect(reservarIdempotencia).not.toHaveBeenCalled();
    expect(transmitirCartaRegistrada).not.toHaveBeenCalled();
    expect(db.escritas).toEqual([]);
  });

  it("evento de outro tipo continua recusado antes de olhar a configuração", async () => {
    const db = fakeAdmin(evento({ tipo: "cancelada" }));

    const resposta = await POST(req("clique-1"), ctx());

    expect(resposta.status).toBe(422);
    const corpo = (await resposta.json()) as { error?: { code?: string } };
    expect(corpo.error?.code).toBe("validation_failed");
    expect(carregarContextoSped).not.toHaveBeenCalled();
    expect(db.escritas).toEqual([]);
  });
});
