/**
 * O ORÇAMENTO NÃO SAI PELA NOSSA SESSÃO (decisão do dono, 01/12/2026).
 *
 * A rota gera o PDF e devolve telefone/número para a tela abrir o WhatsApp DO
 * OPERADOR em `wa.me`. O requisito tem uma parte negativa que vale testar:
 * nada do canal — nem `sendMessageHandler`, nem `enviarParaProspect`, nem
 * consulta de `channel_sessions`.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import { requireRole } from "@/lib/auth/require-role";
import { ensureConversation } from "@/lib/automation/start-conversation";
import { emitenteDoPdf } from "@/lib/comercial/emitente-pdf";
import { montarPedidosPdf } from "@/lib/comercial/montar-pedidos";
import { renderPedidoPdf } from "@/lib/comercial/pedido-pdf";
import { enviarParaProspect } from "@/lib/prospeccao/envio";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/prospeccao/envio", () => ({ enviarParaProspect: vi.fn() }));
vi.mock("@/lib/automation/start-conversation", () => ({ ensureConversation: vi.fn() }));
vi.mock("@/app/api/v1/messages/_handler", () => ({ sendMessageHandler: vi.fn() }));
vi.mock("@/lib/comercial/orcamento-link", () => ({ assinarOrcamento: vi.fn(() => "token") }));
vi.mock("@/lib/comercial/emitente-pdf", () => ({ emitenteDoPdf: vi.fn() }));
vi.mock("@/lib/comercial/montar-pedidos", () => ({ montarPedidosPdf: vi.fn() }));
vi.mock("@/lib/comercial/pedido-pdf", () => ({ renderPedidoPdf: vi.fn() }));
vi.mock("@/lib/env", () => ({ env: { NEXT_PUBLIC_APP_URL: "https://app.test" } }));

const ORG = "22222222-2222-4222-8222-222222222222";
const PEDIDO = "33333333-3333-4333-8333-333333333333";
const CONTATO = "44444444-4444-4444-8444-444444444444";

let pedido: Record<string, unknown>;
let contato: Record<string, unknown> | null;
let tabelasLidas: string[];

function adminFalso() {
  return {
    from(tabela: string) {
      tabelasLidas.push(tabela);
      const q: Record<string, unknown> = {};
      q.select = () => q;
      q.eq = () => q;
      q.maybeSingle = () =>
        Promise.resolve({
          data: tabela === "commercial_orders" ? pedido : tabela === "contacts" ? contato : null,
          error: null,
        });
      return q;
    },
  };
}

function chamar() {
  return import("@/app/api/v1/commercial-orders/[id]/orcamento/route").then(({ POST }) =>
    POST(
      new NextRequest(`http://x/api/v1/commercial-orders/${PEDIDO}/orcamento`, {
        method: "POST",
        body: "{}",
        headers: { "content-type": "application/json" },
      }),
      { params: Promise.resolve({ id: PEDIDO }) },
    ),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  pedido = {
    id: PEDIDO,
    numero: 10,
    status: "rascunho",
    contact_id: CONTATO,
    cliente_nome: "Cliente Teste",
    total_cents: 12345,
  };
  contato = { id: CONTATO, phone_number: "47999998888" };
  tabelasLidas = [];

  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "u1" },
    org: { orgId: ORG, role: "agent" },
  } as never);
  vi.mocked(createAdminClient).mockReturnValue(adminFalso() as never);
  vi.mocked(createClient).mockResolvedValue({} as never);
  vi.mocked(emitenteDoPdf).mockResolvedValue({
    nome: "Bill Comercio",
    documento: null,
    telefone: null,
    endereco: null,
    logo: null,
  });
  vi.mocked(montarPedidosPdf).mockResolvedValue([{ numero: 10 } as never]);
  vi.mocked(renderPedidoPdf).mockResolvedValue(Buffer.from("%PDF-orcamento"));
});

describe("POST /orcamento — PDF + dados para o wa.me do operador", () => {
  it("devolve o PDF, o telefone normalizado e o número; nada do canal", async () => {
    const res = await chamar();
    const corpo = (await res.json()) as { data: Record<string, unknown> };

    expect(res.status).toBe(200);
    expect(corpo.data).toMatchObject({
      url: "https://app.test/o/token",
      numero: 10,
      nome_empresa: "Bill Comercio",
      telefone: "+5547999998888",
      pdf_nome: "orcamento-10.pdf",
      motivo: null,
    });
    expect(Buffer.from(String(corpo.data.pdf_base64), "base64").toString("utf8")).toBe(
      "%PDF-orcamento",
    );

    // O PONTO DO REQUISITO: nenhum caminho de envio do nosso WhatsApp.
    expect(sendMessageHandler).not.toHaveBeenCalled();
    expect(enviarParaProspect).not.toHaveBeenCalled();
    expect(ensureConversation).not.toHaveBeenCalled();
    expect(tabelasLidas).not.toContain("channel_sessions");
  });

  it("sem telefone devolve o motivo e ainda entrega o PDF", async () => {
    contato = { id: CONTATO, phone_number: null };
    const corpo = (await (await chamar()).json()) as { data: Record<string, unknown> };

    expect(corpo.data).toMatchObject({ telefone: null, motivo: "sem_telefone" });
    expect(corpo.data.pdf_base64).toEqual(expect.any(String));
  });

  it("sem cliente vinculado devolve sem_cliente e o PDF", async () => {
    pedido = { ...pedido, contact_id: null };
    contato = null;
    const corpo = (await (await chamar()).json()) as { data: Record<string, unknown> };

    expect(corpo.data).toMatchObject({ telefone: null, motivo: "sem_cliente" });
    expect(corpo.data.pdf_base64).toEqual(expect.any(String));
  });

  it("falha ao renderizar o PDF é 500, sem enviar nada", async () => {
    vi.mocked(renderPedidoPdf).mockRejectedValue(new Error("render fora"));
    const res = await chamar();

    expect(res.status).toBe(500);
    expect(sendMessageHandler).not.toHaveBeenCalled();
    expect(enviarParaProspect).not.toHaveBeenCalled();
  });
});
