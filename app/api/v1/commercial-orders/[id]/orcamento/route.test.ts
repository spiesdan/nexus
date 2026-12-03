/**
 * O ORÇAMENTO SAI COMO DOCUMENTO PELA SESSÃO CONFIGURADA.
 *
 * Decisão do dono (01/12/2026): o PDF é enviado pela sessão escolhida em
 * `organizations.settings.orcamento_pdf.channel_session_id`, com conversa e
 * mensagem no inbox. Sem configuração/sessão/telefone, a resposta diz o MOTIVO
 * e NADA é enviado — não existe fallback automático de texto.
 */
import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import { isMediaPathOwnedBy } from "@/lib/messaging/media/upload-validation";
import { requireRole } from "@/lib/auth/require-role";
import { ensureConversation } from "@/lib/automation/start-conversation";
import { sessaoDeEnvioValida } from "@/lib/channels";
import { garantirCodigoDoOrcamento } from "@/lib/comercial/orcamento-codigo-db";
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
vi.mock("@/lib/channels", () => ({ sessaoDeEnvioValida: vi.fn() }));
vi.mock("@/app/api/v1/messages/_handler", () => ({ sendMessageHandler: vi.fn() }));
vi.mock("@/lib/comercial/orcamento-codigo-db", () => ({ garantirCodigoDoOrcamento: vi.fn() }));
vi.mock("@/lib/comercial/emitente-pdf", () => ({ emitenteDoPdf: vi.fn() }));
vi.mock("@/lib/comercial/montar-pedidos", () => ({ montarPedidosPdf: vi.fn() }));
vi.mock("@/lib/comercial/pedido-pdf", () => ({ renderPedidoPdf: vi.fn() }));
vi.mock("@/lib/env", () => ({ env: { NEXT_PUBLIC_APP_URL: "https://app.test" } }));

const ORG = "22222222-2222-4222-8222-222222222222";
const PEDIDO = "33333333-3333-4333-8333-333333333333";
const CONTATO = "44444444-4444-4444-8444-444444444444";
const SESSAO = "55555555-5555-4555-8555-555555555555";
const CONVERSA = "66666666-6666-4666-8666-666666666666";
const OUTRA_ORG = "77777777-7777-4777-8777-777777777777";

let pedido: Record<string, unknown>;
let contato: Record<string, unknown> | null;
let settings: Record<string, unknown>;
let sessaoValida: { id: string; status: string } | null;
let uploadResultado: { error: { message: string } | null };
let uploads: { caminho: string; bytes: Buffer; opcoes: unknown }[];
let tabelas: string[];

function adminFalso() {
  return {
    from(tabela: string) {
      tabelas.push(tabela);
      const q: Record<string, unknown> = {};
      q.select = () => q;
      const filtros: Record<string, unknown> = {};
      q.eq = (coluna: string, valor: unknown) => {
        filtros[coluna] = valor;
        return q;
      };
      q.maybeSingle = () => {
        const foraDaOrg =
          tabela === "commercial_orders" &&
          filtros.organization_id !== undefined &&
          filtros.organization_id !== pedido.organization_id;
        return Promise.resolve({
          data: foraDaOrg
            ? null
            : tabela === "commercial_orders"
              ? pedido
              : tabela === "contacts"
                ? contato
                : tabela === "organizations"
                  ? { settings }
                  : null,
          error: null,
        });
      };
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

function chamar(corpo: Record<string, unknown> = {}) {
  return import("@/app/api/v1/commercial-orders/[id]/orcamento/route").then(({ POST }) =>
    POST(
      new NextRequest(`http://x/api/v1/commercial-orders/${PEDIDO}/orcamento`, {
        method: "POST",
        body: JSON.stringify(corpo),
        headers: { "content-type": "application/json" },
      }),
      { params: Promise.resolve({ id: PEDIDO }) },
    ),
  );
}

beforeEach(() => {
  process.env.ORCAMENTO_CODE_PEPPER = "p".repeat(44);
  vi.clearAllMocks();
  pedido = {
    id: PEDIDO,
    organization_id: ORG,
    numero: 10,
    status: "rascunho",
    contact_id: CONTATO,
    cliente_nome: "Cliente Teste",
    total_cents: 12345,
  };
  contato = { id: CONTATO, phone_number: "47999998888" };
  settings = { pdf_nome: "Billy", orcamento_pdf: { channel_session_id: SESSAO } };
  sessaoValida = { id: SESSAO, status: "WORKING" };
  uploadResultado = { error: null };
  uploads = [];
  tabelas = [];

  vi.mocked(garantirCodigoDoOrcamento).mockResolvedValue("ABCDEFGHJKMN");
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
  vi.mocked(sessaoDeEnvioValida).mockImplementation(async () => sessaoValida);
  vi.mocked(sendMessageHandler).mockResolvedValue({ id: "m1", status: "queued" } as never);
});

describe("POST /orcamento — envio como documento pela sessão configurada", () => {
  it("envia o PDF: conversa, upload no escopo e sendMessageHandler document", async () => {
    const res = await chamar({ enviar: true, mensagem: "Legenda do modal" });
    const corpo = (await res.json()) as { data: Record<string, unknown> };

    expect(res.status).toBe(200);
    expect(corpo.data).toMatchObject({
      enviado: true,
      motivo: null,
      legenda_usada: "Legenda do modal",
    });
    expect(ensureConversation).toHaveBeenCalledWith(expect.anything(), ORG, CONTATO, SESSAO);
    expect(uploads).toHaveLength(1);
    expect(uploads[0]?.caminho).toMatch(
      new RegExp(`^${ORG}/${CONVERSA}/ORC-0010-[a-z0-9]{8}\\.pdf$`),
    );
    expect(uploads[0]?.opcoes).toMatchObject({ contentType: "application/pdf", upsert: false });

    expect(sendMessageHandler).toHaveBeenCalledTimes(1);
    const [, ctx, entrada] = vi.mocked(sendMessageHandler).mock.calls[0]!;
    expect(ctx).toMatchObject({ organization_id: ORG, actor: { type: "user", id: "u1" } });
    expect(entrada).toMatchObject({
      conversation_id: CONVERSA,
      type: "document",
      body: "Legenda do modal",
      media_storage_path: uploads[0]?.caminho,
      media_filename: "ORC-0010.pdf",
      media_mime: "application/pdf",
      metadata: { origem: "orcamento_pdf", order_id: PEDIDO },
    });
    expect(enviarParaProspect).not.toHaveBeenCalled();
  });

  it("duas emissões do mesmo pedido: paths únicos, nome exibido igual", async () => {
    await chamar({ enviar: true });
    await chamar({ enviar: true });

    const entradas = vi.mocked(sendMessageHandler).mock.calls.map(
      (c) =>
        c[2] as {
          media_storage_path: string;
          media_filename?: string;
        },
    );
    expect(entradas).toHaveLength(2);
    expect(entradas[0]!.media_filename).toBe("ORC-0010.pdf");
    expect(entradas[1]!.media_filename).toBe("ORC-0010.pdf");
    // O hash no basename é o que evita colisão com upsert:false.
    expect(entradas[0]!.media_storage_path).not.toBe(entradas[1]!.media_storage_path);
    for (const e of entradas) {
      expect(e.media_storage_path).toMatch(
        new RegExp(`^${ORG}/${CONVERSA}/ORC-0010-[a-z0-9]{8}\\.pdf$`),
      );
    }
  });

  it("legenda vazia usa a canônica com número, empresa e link", async () => {
    await chamar({ enviar: true });
    const entrada = vi.mocked(sendMessageHandler).mock.calls[0]?.[2] as { body: string };
    expect(entrada.body).toBe(
      "Olá! Segue o orçamento nº 10, em PDF.\n\n" +
        "Para aprovar online, abra: https://app.test/o/ABCDEFGHJKMN",
    );
  });

  it("sem número configurado não envia e diz o motivo", async () => {
    settings = { orcamento_pdf: {} };
    const corpo = (await (await chamar({ enviar: true })).json()) as {
      data: Record<string, unknown>;
    };

    expect(corpo.data).toMatchObject({ enviado: false, motivo: "sem_numero_configurado" });
    expect(ensureConversation).not.toHaveBeenCalled();
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });

  it("sessão inválida não cai para outra: devolve sem_sessao", async () => {
    sessaoValida = null;
    const corpo = (await (await chamar({ enviar: true })).json()) as {
      data: Record<string, unknown>;
    };

    expect(corpo.data).toMatchObject({ enviado: false, motivo: "sem_sessao" });
    expect(ensureConversation).not.toHaveBeenCalled();
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });

  it("sessão configurada que sumiu é sem_sessao", async () => {
    sessaoValida = null;
    const corpo = (await (await chamar({ enviar: true })).json()) as {
      data: Record<string, unknown>;
    };

    expect(corpo.data).toMatchObject({ enviado: false, motivo: "sem_sessao" });
    expect(ensureConversation).not.toHaveBeenCalled();
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });

  it("sessão configurada mas não WORKING é sessao_caida", async () => {
    sessaoValida = { id: SESSAO, status: "STOPPED" };
    const corpo = (await (await chamar({ enviar: true })).json()) as {
      data: Record<string, unknown>;
    };

    expect(corpo.data).toMatchObject({ enviado: false, motivo: "sessao_caida" });
    expect(ensureConversation).not.toHaveBeenCalled();
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });

  it("falha de upload não cai em texto automático", async () => {
    uploadResultado = { error: { message: "storage fora" } };
    const corpo = (await (await chamar({ enviar: true })).json()) as {
      data: Record<string, unknown>;
    };

    expect(corpo.data).toMatchObject({ enviado: false, motivo: "falha_documento" });
    expect(sendMessageHandler).not.toHaveBeenCalled();
    expect(enviarParaProspect).not.toHaveBeenCalled();
  });

  it("falha do sendMessageHandler é falha_envio, sem texto automático", async () => {
    vi.mocked(sendMessageHandler).mockRejectedValue(new Error("adapter fora"));
    const corpo = (await (await chamar({ enviar: true })).json()) as {
      data: Record<string, unknown>;
    };

    expect(corpo.data).toMatchObject({ enviado: false, motivo: "falha_envio" });
    expect(enviarParaProspect).not.toHaveBeenCalled();
  });

  it("sem telefone devolve o motivo e não toca na conversa", async () => {
    contato = { id: CONTATO, phone_number: null };
    const corpo = (await (await chamar({ enviar: true })).json()) as {
      data: Record<string, unknown>;
    };

    expect(corpo.data).toMatchObject({ enviado: false, motivo: "sem_telefone" });
    expect(corpo.data.pdf_base64).toEqual(expect.any(String));
    expect(ensureConversation).not.toHaveBeenCalled();
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });

  it("sem cliente devolve sem_cliente e ainda entrega o PDF", async () => {
    pedido = { ...pedido, contact_id: null };
    contato = null;
    const corpo = (await (await chamar({ enviar: true })).json()) as {
      data: Record<string, unknown>;
    };

    expect(corpo.data).toMatchObject({ enviado: false, motivo: "sem_cliente" });
    expect(corpo.data.pdf_base64).toEqual(expect.any(String));
  });

  it.each(["aprovado", "faturado", "concluido", "expedido", "entregue"])(
    "pós-orçamento (%s) envia o PDF e NÃO assina link de aprovação",
    async (status) => {
      pedido = { ...pedido, status };
      const res = await chamar({ enviar: true });
      const corpo = (await res.json()) as { data: Record<string, unknown> };

      expect(res.status).toBe(200);
      expect(corpo.data).toMatchObject({
        enviado: true,
        motivo: null,
        url: null,
        pdf_nome: "PED-0010.pdf",
      });
      expect(JSON.stringify(corpo.data)).not.toContain("/o/");
      const legenda = vi.mocked(sendMessageHandler).mock.calls[0]?.[2] as { body: string };
      expect(legenda.body).toBe("Olá! Segue o pedido nº 10, em PDF.");
      expect(legenda.body).not.toContain("Para aprovar online");
      expect(garantirCodigoDoOrcamento).not.toHaveBeenCalled();
      expect(sendMessageHandler).toHaveBeenCalledTimes(1);
      const entrada = vi.mocked(sendMessageHandler).mock.calls[0]?.[2] as {
        metadata: Record<string, unknown>;
        media_storage_path: string;
      };
      expect(entrada.metadata).toMatchObject({ origem: "pedido_pdf", order_id: PEDIDO });
      expect(entrada.media_storage_path).toMatch(/\/PED-0010-[a-z0-9]{8}\.pdf$/);
      expect(entrada).toMatchObject({ media_filename: "PED-0010.pdf" });
    },
  );

  it("em_analise continua assinando o link de aprovação", async () => {
    pedido = { ...pedido, status: "em_analise" };
    const corpo = (await (await chamar({ enviar: true })).json()) as {
      data: Record<string, unknown>;
    };

    expect(corpo.data.url).toBe("https://app.test/o/ABCDEFGHJKMN");
    expect(garantirCodigoDoOrcamento).toHaveBeenCalledTimes(1);
    expect(sendMessageHandler).toHaveBeenCalledTimes(1);
  });

  it("pedido de OUTRA organização é 404 e não gera nada", async () => {
    pedido = { ...pedido, organization_id: OUTRA_ORG };
    const res = await chamar({ enviar: true });

    expect(res.status).toBe(404);
    expect(renderPedidoPdf).not.toHaveBeenCalled();
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });

  it("a resposta é privada: cache-control no-store", async () => {
    const res = await chamar();
    expect(res.headers.get("cache-control")).toContain("no-store");
  });

  it("cancelado é 409 sem assinar e sem gerar PDF", async () => {
    pedido = { ...pedido, status: "cancelado" };
    const res = await chamar({ enviar: true });

    expect(res.status).toBe(409);
    expect(garantirCodigoDoOrcamento).not.toHaveBeenCalled();
    expect(renderPedidoPdf).not.toHaveBeenCalled();
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });

  it("pepper explícito curto: orçamento 503 e o pós segue (não emite link)", async () => {
    const anterior = process.env.ORCAMENTO_CODE_PEPPER;
    process.env.ORCAMENTO_CODE_PEPPER = "1234567890";
    try {
      pedido = { ...pedido, status: "rascunho" };
      const bloqueado = await chamar({ enviar: true });
      expect(bloqueado.status).toBe(503);
      expect(garantirCodigoDoOrcamento).not.toHaveBeenCalled();

      // O pós-orçamento manda o PDF SEM link; não depende do pepper.
      pedido = { ...pedido, status: "aprovado" };
      const pos = await chamar({ enviar: true });
      expect(pos.status).toBe(200);
      expect(garantirCodigoDoOrcamento).not.toHaveBeenCalled();
    } finally {
      if (anterior === undefined) delete process.env.ORCAMENTO_CODE_PEPPER;
      else process.env.ORCAMENTO_CODE_PEPPER = anterior;
    }
  });

  it("pós-orçamento com enviar:false é 409 (não há link de aprovação)", async () => {
    pedido = { ...pedido, status: "aprovado" };
    const res = await chamar();

    expect(res.status).toBe(409);
    expect(garantirCodigoDoOrcamento).not.toHaveBeenCalled();
    expect(renderPedidoPdf).not.toHaveBeenCalled();
  });

  it("pós-orçamento sem número configurado devolve o motivo e url null", async () => {
    pedido = { ...pedido, status: "faturado" };
    settings = { orcamento_pdf: {} };
    const corpo = (await (await chamar({ enviar: true })).json()) as {
      data: Record<string, unknown>;
    };

    expect(corpo.data).toMatchObject({
      enviado: false,
      motivo: "sem_numero_configurado",
      url: null,
    });
    expect(garantirCodigoDoOrcamento).not.toHaveBeenCalled();
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });

  it("sem enviar só gera o PDF e não toca no canal", async () => {
    const res = await chamar();
    const corpo = (await res.json()) as { data: Record<string, unknown> };

    expect(res.status).toBe(200);
    expect(corpo.data).toMatchObject({ motivo: null, pdf_nome: "ORC-0010.pdf" });
    expect(corpo.data).not.toHaveProperty("enviado");
    expect(ensureConversation).not.toHaveBeenCalled();
    expect(sendMessageHandler).not.toHaveBeenCalled();
    expect(tabelas).not.toContain("channel_sessions");
  });
});

afterAll(() => {
  delete process.env.ORCAMENTO_CODE_PEPPER;
});
