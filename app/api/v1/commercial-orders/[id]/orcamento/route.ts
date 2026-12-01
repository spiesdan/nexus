import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { ensureConversation } from "@/lib/automation/start-conversation";
import { emitenteDoPdf } from "@/lib/comercial/emitente-pdf";
import { montarPedidosPdf } from "@/lib/comercial/montar-pedidos";
import { assinarOrcamento } from "@/lib/comercial/orcamento-link";
import { renderPedidoPdf } from "@/lib/comercial/pedido-pdf";
import { normalizaTelefone } from "@/lib/contacts/csv";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { formatCentsBRL } from "@/lib/money";
import { enviarParaProspect } from "@/lib/prospeccao/envio";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/**
 * GERA O LINK DO ORÇAMENTO — e, se pedido, manda no WhatsApp do cliente.
 *
 * O link é a parte que funciona SEMPRE: ele não depende de WhatsApp conectado,
 * então o operador pode copiar e colar na conversa que já tem aberta. O envio
 * automático é conveniência, e quando não dá (sem sessão, cliente sem telefone)
 * a resposta diz o MOTIVO em vez de fingir que enviou.
 *
 * Só pedido no estágio de orçamento (`rascunho`/`em_analise`) ganha link: um
 * pedido já faturado não é proposta, é documento fiscal — e o link público não
 * pode mexer nele.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "commercial_orders" });
  if (!authz.ok) return authz.response;

  const { id } = await params;
  const corpo = (await req.json().catch(() => null)) as { enviar?: unknown } | null;
  const enviar = corpo?.enviar === true;

  const admin = createAdminClient();
  const { data: pedidoDb } = await admin
    .from("commercial_orders")
    .select("id, numero, status, contact_id, cliente_nome, total_cents")
    .eq("id", id)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();
  if (!pedidoDb) return fail("not_found", "Pedido não encontrado.", 404, { requestId });

  const pedido = pedidoDb as unknown as {
    id: string;
    numero: number;
    status: string;
    contact_id: string | null;
    cliente_nome: string;
    total_cents: number;
  };

  if (pedido.status !== "rascunho" && pedido.status !== "em_analise") {
    return fail(
      "conflict",
      "Este pedido já saiu do orçamento. O link só vale para rascunho ou pedido em análise.",
      409,
      { requestId },
    );
  }

  const token = assinarOrcamento({ orderId: pedido.id, orgId: authz.org.orgId });
  const url = `${env.NEXT_PUBLIC_APP_URL.replace(/\/+$/, "")}/o/${token}`;

  // O contato é lido SEMPRE (e não só no caminho de envio): a tela precisa do
  // telefone dele para abrir a conversa com o link pronto quando o envio
  // automático não é possível. Normalizar aqui, com a regra da casa, evita o
  // `wa.me/49…` sem DDI — que disca para outro país.
  let contato: {
    id: string;
    name: string | null;
    display_name: string | null;
  } | null = null;
  let telefone: string | null = null;
  if (pedido.contact_id) {
    const { data: contatoDb } = await admin
      .from("contacts")
      .select("id, name, display_name, phone_number")
      .eq("id", pedido.contact_id)
      .eq("organization_id", authz.org.orgId)
      .maybeSingle();
    const c = contatoDb as unknown as {
      id: string;
      name: string | null;
      display_name: string | null;
      phone_number: string | null;
    } | null;
    if (c) {
      contato = { id: c.id, name: c.name, display_name: c.display_name };
      telefone = c.phone_number ? normalizaTelefone(c.phone_number) : null;
    }
  }

  if (!enviar) {
    return ok({ url, enviado: false, motivo: null, telefone }, { requestId });
  }

  // ── Envio pelo WhatsApp ──────────────────────────────────────────────────
  const { data: sessao } = await admin
    .from("channel_sessions")
    .select("id")
    .eq("organization_id", authz.org.orgId)
    .eq("status", "WORKING")
    .is("archived_at", null)
    .limit(1)
    .maybeSingle();
  const sessaoId = (sessao as unknown as { id?: string } | null)?.id ?? null;
  if (!sessaoId) {
    return ok({ url, enviado: false, motivo: "sem_sessao", telefone }, { requestId });
  }

  if (!contato) {
    return ok({ url, enviado: false, motivo: "sem_cliente", telefone }, { requestId });
  }

  if (!telefone) {
    return ok({ url, enviado: false, motivo: "sem_telefone", telefone }, { requestId });
  }

  const { data: org } = await admin
    .from("organizations")
    .select("display_name")
    .eq("id", authz.org.orgId)
    .maybeSingle();
  const nomeDaEmpresa =
    (org as unknown as { display_name?: string } | null)?.display_name ?? "Orçamento";

  const mensagem =
    `Orçamento #${pedido.numero} — ${nomeDaEmpresa}\n` +
    `Total: ${formatCentsBRL(pedido.total_cents)}\n` +
    `Veja os itens e aprove por aqui: ${url}`;

  /**
   * O PDF VAI COMO DOCUMENTO; O TEXTO É O PLANO B.
   *
   * O botão "Enviar por WhatsApp" mandava só o texto com o link, e o orçamento
   * impresso nunca chegava no cliente. Aqui o mesmo PDF da rota
   * `/commercial-orders/[id]/pdf` (mesmos `emitenteDoPdf` + `montarPedidosPdf`)
   * sobe para `whatsapp-media` no caminho `{org}/{conversa}/…`, que é o que o
   * `sendMessageHandler` aceita (`isMediaPathOwnedBy`), e sai como `document`
   * com a mensagem atual de legenda.
   *
   * Qualquer falha (PDF, conversa, upload, envio) NÃO derruba o orçamento: cai
   * no texto de sempre e devolve `motivo_documento`. Quando o documento sai,
   * o texto não é chamado — nada de duplicar.
   */
  let motivoDocumento: string | null = null;
  try {
    const supabase = await createClient();
    const [emitente, pedidosPdf] = await Promise.all([
      emitenteDoPdf(supabase, authz.org.orgId),
      montarPedidosPdf(supabase, authz.org.orgId, [pedido.id]),
    ]);
    const pedidoPdf = pedidosPdf[0];
    if (!pedidoPdf) throw new Error("sem_dados_pdf");
    const pdf = await renderPedidoPdf(emitente, pedidoPdf);
    if (!pdf || pdf.length === 0) throw new Error("pdf_vazio");

    const conversaId = await ensureConversation(admin, authz.org.orgId, contato.id, sessaoId);
    // Nome legível, único por envio: o cliente vê "orcamento-1234-ab12cd34.pdf".
    const curto = randomUUID().slice(0, 8);
    const caminho = `${authz.org.orgId}/${conversaId}/orcamento-${pedido.numero}-${curto}.pdf`;
    const { error: erroUpload } = await admin.storage
      .from("whatsapp-media")
      .upload(caminho, pdf, { contentType: "application/pdf", upsert: false });
    if (erroUpload) throw new Error("falha_upload");

    await sendMessageHandler(
      admin,
      { organization_id: authz.org.orgId, actor: { type: "user", id: authz.user.id }, requestId },
      {
        conversation_id: conversaId,
        type: "document",
        body: mensagem,
        media_storage_path: caminho,
        media_mime: "application/pdf",
        media_size_bytes: pdf.length,
        metadata: { origem: "orcamento_pdf", order_id: pedido.id },
      },
    );

    return ok(
      { url, enviado: true, motivo: null, telefone, documento: true, motivo_documento: null },
      { requestId },
    );
  } catch (erro) {
    const codigo = erro instanceof Error ? erro.message : "";
    motivoDocumento = codigo === "falha_upload" ? "falha_upload" : "falha_documento";
    // Sem telefone no log (LGPD): só org, pedido e o passo que falhou.
    logger.warn("[commercial-orders.orcamento] PDF não enviado; caindo no texto", {
      organization_id: authz.org.orgId,
      order_id: pedido.id,
      motivo: motivoDocumento,
    });
  }

  const resultado = await enviarParaProspect(admin, {
    orgId: authz.org.orgId,
    usuarioId: authz.user.id,
    requestId,
    sessaoId,
    prospect: {
      id: contato.id,
      nome: contato.display_name ?? contato.name ?? pedido.cliente_nome,
      telefone_normalizado: telefone,
    },
    mensagem,
  });

  if (!resultado.ok) {
    return ok(
      {
        url,
        enviado: false,
        motivo: "falha_envio",
        telefone,
        documento: false,
        motivo_documento: motivoDocumento,
      },
      { requestId },
    );
  }
  return ok(
    {
      url,
      enviado: true,
      motivo: null,
      telefone,
      documento: false,
      motivo_documento: motivoDocumento,
    },
    { requestId },
  );
}
