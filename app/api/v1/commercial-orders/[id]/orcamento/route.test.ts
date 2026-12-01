/**
 * O ORÇAMENTO NO WHATSAPP — PDF COMO DOCUMENTO, TEXTO COMO PLANO B.
 *
 * O defeito: o botão mandava só o texto com o link, e o PDF nunca chegava.
 * Aqui se mede o caminho novo pelo que ele entrega ao `sendMessageHandler`
 * (documento com `media_storage_path` no escopo da conversa) e o plano B pelo
 * que ele NÃO faz (não chama o documento de novo quando o texto assume).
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
const SESSAO = "55555555-5555-4555-8555-555555555555";
const CONVERSA = "66666666-6666-4666-8666-666666666666";

let pedido: Record<string, unknown>;
let contato: Record<string, unknown> | null;
let sessao: Record<string, unknown> | null;
let uploadResultado: { error: { message: string } | null };
let uploads: { caminho: string; bytes: Buffer; opcoes: unknown }[];

function adminFalso() {
  return {
    from(tabela: string) {
      const q: Record<string, unknown> = {};
      q.select = () => q;
      q.eq = () => q;
      q.is = () => q;
      q.limit = () => q;
      q.maybeSingle = () =>
        Promise.resolve({
          data:
            tabela === "commercial_orders"
              ? pedido
              : tabela === "contacts"
                ? contato
                : tabela === "channel_sessions"
                  ? sessao
                  : tabela === "organizations"
                    ? { display_name: "Bill Comercio" }
                    : null,
          error: null,
        });
      return q;
    },
    storage: {
      from: () => ({
        upload: (caminho: string, bytes: Buffer, opcoes: unknown) => {
          uploads.push({ caminho, bytes, opcoes });
          return Promise.resolve(uploadResultado);
        },
      }),
    },
  };
}

function chamar(enviar = true) {
  return import("@/app/api/v1/commercial-orders/[id]/orcamento/route").then(({ POST }) =>
    POST(
      new NextRequest(`http://x/api/v1/commercial-orders/${PEDIDO}/orcamento`, {
        method: "POST",
        body: JSON.stringify({ enviar }),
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
  contato = {
    id: CONTATO,
    name: "Cliente Teste",
    display_name: "Cliente Teste",
    phone_number: "47999998888",
  };
  sessao = { id: SESSAO };
  uploadResultado = { error: null };
  uploads = [];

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
  vi.mocked(ensureConversation).mockResolvedValue(CONVERSA);
  vi.mocked(sendMessageHandler).mockResolvedValue({ id: "m1", status: "queued" } as never);
  vi.mocked(enviarParaProspect).mockResolvedValue({ ok: true } as never);
});

describe("POST /orcamento — PDF como documento", () => {
  it("sobe o PDF no escopo da conversa e envia como documento, sem chamar o texto", async () => {
    const res = await chamar(true);
    const corpo = (await res.json()) as { data: Record<string, unknown> };

    expect(res.status).toBe(200);
    expect(ensureConversation).toHaveBeenCalledWith(
      expect.anything(),
      ORG,
      CONTATO,
      SESSAO,
    );
    expect(uploads).toHaveLength(1);
    expect(uploads[0]?.caminho).toMatch(
      new RegExp(`^${ORG}/${CONVERSA}/orcamento-10-[a-z0-9]{8}\\.pdf$`),
    );
    expect(uploads[0]?.opcoes).toMatchObject({ contentType: "application/pdf", upsert: false });

    expect(sendMessageHandler).toHaveBeenCalledTimes(1);
    const [cliente, ctx, entrada] = vi.mocked(sendMessageHandler).mock.calls[0]!;
    expect(cliente).toBeDefined();
    expect(ctx).toMatchObject({ organization_id: ORG, actor: { type: "user", id: "u1" } });
    expect(entrada).toMatchObject({
      conversation_id: CONVERSA,
      type: "document",
      media_storage_path: uploads[0]?.caminho,
      media_mime: "application/pdf",
      body: expect.stringContaining("Orçamento #10"),
    });
    expect(entrada.body).toContain("https://app.test/o/token");

    expect(enviarParaProspect).not.toHaveBeenCalled();
    expect(corpo.data).toMatchObject({ enviado: true, documento: true, motivo: null });
  });

  it("falha do upload cai no texto, com motivo, e não envia documento", async () => {
    uploadResultado = { error: { message: "storage fora" } };

    const res = await chamar(true);
    const corpo = (await res.json()) as { data: Record<string, unknown> };

    expect(sendMessageHandler).not.toHaveBeenCalled();
    expect(enviarParaProspect).toHaveBeenCalledTimes(1);
    expect(corpo.data).toMatchObject({
      enviado: true,
      documento: false,
      motivo_documento: "falha_upload",
    });
  });

  it("falha do upload E do texto devolve motivo de envio, sem duplicar", async () => {
    uploadResultado = { error: { message: "storage fora" } };
    vi.mocked(enviarParaProspect).mockResolvedValue({ ok: false } as never);

    const res = await chamar(true);
    const corpo = (await res.json()) as { data: Record<string, unknown> };

    expect(sendMessageHandler).not.toHaveBeenCalled();
    expect(corpo.data).toMatchObject({
      enviado: false,
      motivo: "falha_envio",
      motivo_documento: "falha_upload",
    });
  });

  it("sem sessão devolve o motivo e não tenta PDF nem texto", async () => {
    sessao = null;
    const res = await chamar(true);
    const corpo = (await res.json()) as { data: Record<string, unknown> };

    expect(corpo.data).toMatchObject({ enviado: false, motivo: "sem_sessao" });
    expect(ensureConversation).not.toHaveBeenCalled();
    expect(sendMessageHandler).not.toHaveBeenCalled();
    expect(enviarParaProspect).not.toHaveBeenCalled();
  });

  it("sem telefone devolve o motivo e não tenta PDF nem texto", async () => {
    contato = { id: CONTATO, name: "Cliente", display_name: "Cliente", phone_number: null };
    const res = await chamar(true);
    const corpo = (await res.json()) as { data: Record<string, unknown> };

    expect(corpo.data).toMatchObject({ enviado: false, motivo: "sem_telefone" });
    expect(ensureConversation).not.toHaveBeenCalled();
    expect(sendMessageHandler).not.toHaveBeenCalled();
    expect(enviarParaProspect).not.toHaveBeenCalled();
  });
});
