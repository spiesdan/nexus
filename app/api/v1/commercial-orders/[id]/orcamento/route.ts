import { randomUUID } from "node:crypto";

import { type NextRequest } from "next/server";
import { z } from "zod";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { ensureConversation } from "@/lib/automation/start-conversation";
import { sessaoDeEnvioValida } from "@/lib/channels";
import { legendaDoEnvio } from "@/lib/comercial/legenda-orcamento";
import { nomeDoArquivoPdf } from "@/lib/comercial/nome-do-pdf";
import { garantirCodigoDoOrcamento } from "@/lib/comercial/orcamento-codigo-db";
import { pepperDoOrcamentoInvalido } from "@/lib/comercial/pepper";
import { gerarOrcamentoPdf } from "@/lib/comercial/orcamento-pdf";
import { normalizaTelefone } from "@/lib/contacts/csv";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/**
 * GERA O ORÇAMENTO — e, quando pedido, ENVIA O PDF COMO DOCUMENTO.
 *
 * Decisão do dono (01/12/2026): o PDF sai como documento pela sessão de
 * WhatsApp CONFIGURADA em `organizations.settings.orcamento_pdf
 * .channel_session_id`, com conversa e mensagem no inbox. O link/Web Share é
 * reserva manual da tela, nunca fallback automático: um texto que o operador
 * acha que era o PDF é pior que a falha visível.
 *
 * Sem a configuração, a sessão caída ou o telefone ausente, a resposta diz o
 * MOTIVO e não envia nada. A geração do arquivo fica em `gerarOrcamentoPdf` e
 * não toca em canal; o envio é o único ponto que fala com o adapter.
 */
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** A resposta tem telefone e o PDF do pedido; cache privado é obrigatório. */
const NO_STORE = { "cache-control": "no-store, max-age=0" } as const;

const corpoSchema = z.object({
  enviar: z.boolean().optional().default(false),
  mensagem: z.string().trim().max(2000).optional(),
});

function okPrivado<T>(data: T, opts: { requestId: string }): Response {
  return ok(data, { ...opts, headers: NO_STORE });
}

export async function POST(req: NextRequest, { params }: Params): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "commercial_orders" });
  if (!authz.ok) return authz.response;

  const bruto = await req.json().catch(() => null);
  const parsed = corpoSchema.safeParse(bruto ?? {});
  if (!parsed.success) {
    return fail("validation_failed", "Dados inválidos.", 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }
  const enviar = parsed.data.enviar === true;

  const { id } = await params;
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
  const ehOrcamento = pedido.status === "rascunho" || pedido.status === "em_analise";
  /**
   * PÓS-ORÇAMENTO: o pedido já saiu da proposta, mas o operador continua
   * precisando mandar o PDF ao cliente (repro do dono em 02/12/2026, pedido já
   * aprovado). Estes status enviam o documento SEM emitir token: um link de
   * aprovação para pedido aprovado seria uma porta que não devia existir.
   */
  const ehPosOrcamento =
    pedido.status === "aprovado" ||
    pedido.status === "faturado" ||
    pedido.status === "concluido" ||
    pedido.status === "expedido" ||
    pedido.status === "entregue";

  if (pedido.status === "cancelado") {
    return fail("conflict", "Pedido cancelado não tem orçamento para enviar.", 409, {
      requestId,
    });
  }
  if (!ehOrcamento && !ehPosOrcamento) {
    return fail("conflict", "Este status não permite enviar o PDF do pedido.", 409, { requestId });
  }
  // FAIL-CLOSED ESCOPADO: com pepper explícito curto a chave não entra em
  // HMAC. O pedido pós-orçamento (PDF sem link) continua funcionando.
  if (ehOrcamento && pepperDoOrcamentoInvalido()) {
    return fail(
      "unavailable",
      "O link de aprovação está indisponível: ORCAMENTO_CODE_PEPPER precisa ter 32+ bytes.",
      503,
      { requestId, headers: NO_STORE },
    );
  }
  if (ehPosOrcamento && !enviar) {
    return fail(
      "conflict",
      "Pedido já saiu do orçamento — não há link de aprovação. Use Enviar por WhatsApp para mandar o PDF.",
      409,
      { requestId },
    );
  }

  // Link curto: reusa o código ativo do pedido; o v1 não é mais emitido.
  // Só o ORÇAMENTO gera link; o pós-orçamento nunca chama o gerador.
  let url: string | null = null;
  if (ehOrcamento) {
    try {
      const codigo = await garantirCodigoDoOrcamento(admin, {
        organizationId: authz.org.orgId,
        orderId: pedido.id,
        createdBy: authz.user.id,
      });
      url = `${env.NEXT_PUBLIC_APP_URL.replace(/\/+$/, "")}/o/${codigo}`;
    } catch {
      return fail("internal_error", "Não foi possível gerar o link do orçamento.", 500, {
        requestId,
      });
    }
  }

  let contato: { id: string } | null = null;
  let telefone: string | null = null;
  if (pedido.contact_id) {
    const { data: contatoDb } = await admin
      .from("contacts")
      .select("id, phone_number")
      .eq("id", pedido.contact_id)
      .eq("organization_id", authz.org.orgId)
      .maybeSingle();
    const c = contatoDb as unknown as { id: string; phone_number: string | null } | null;
    if (c) {
      contato = { id: c.id };
      telefone = c.phone_number ? normalizaTelefone(c.phone_number) : null;
    }
  }

  const supabase = await createClient();
  let gerado: { pdf: Buffer; numero: number; nomeEmpresa: string };
  try {
    const resultado = await gerarOrcamentoPdf(supabase, authz.org.orgId, pedido.id);
    if (!resultado) return fail("not_found", "Pedido não encontrado.", 404, { requestId });
    gerado = resultado;
  } catch {
    return fail("internal_error", "Não foi possível gerar o PDF do orçamento.", 500, {
      requestId,
    });
  }

  const payload = {
    url,
    numero: gerado.numero,
    nome_empresa: gerado.nomeEmpresa,
    telefone,
    pdf_base64: gerado.pdf.toString("base64"),
    pdf_nome: nomeDoArquivoPdf(pedido.status, gerado.numero),
  };
  const motivoDeContato = contato ? (telefone ? null : "sem_telefone") : "sem_cliente";

  if (!enviar) {
    return okPrivado({ ...payload, motivo: motivoDeContato }, { requestId });
  }

  if (motivoDeContato || !contato || !telefone) {
    return okPrivado(
      { ...payload, enviado: false, motivo: motivoDeContato ?? "sem_telefone" },
      { requestId },
    );
  }

  // A sessão vem da CONFIGURAÇÃO, nunca do corpo. O id é validado contra a
  // organização a cada envio: a sessão pode ter sido removida/desligada depois
  // de salva.
  const { data: orgDb } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", authz.org.orgId)
    .maybeSingle();
  const settings = ((orgDb as unknown as { settings: Record<string, unknown> | null } | null)
    ?.settings ?? {}) as Record<string, unknown>;
  const config = settings.orcamento_pdf as { channel_session_id?: unknown } | undefined;
  const sessaoConfigurada =
    config && typeof config.channel_session_id === "string" ? config.channel_session_id : null;
  if (!sessaoConfigurada) {
    return okPrivado(
      { ...payload, enviado: false, motivo: "sem_numero_configurado" },
      { requestId },
    );
  }

  // Revalidação imediata antes de enviar, e SEM cair para outra sessão: a
  // sessão configurada é a única candidata. A checagem de provider/colunas
  // seguras mora em `lib/channels`.
  const sessao = await sessaoDeEnvioValida(admin, authz.org.orgId, sessaoConfigurada);
  if (!sessao) {
    return okPrivado({ ...payload, enviado: false, motivo: "sem_sessao" }, { requestId });
  }
  if (sessao.status !== "WORKING") {
    return okPrivado({ ...payload, enviado: false, motivo: "sessao_caida" }, { requestId });
  }

  // O fallback é a MESMA função do textarea do modal — nada de segunda cópia
  // do texto. Orçamento exige link; pedido ignora a url de propósito.
  const legenda =
    (parsed.data.mensagem ?? "").trim() ||
    legendaDoEnvio({
      tipo: ehOrcamento ? "orcamento" : "pedido",
      numero: gerado.numero,
      // O envio por sessão manda o PDF como documento.
      comPdf: true,
      url,
    });

  let conversaId: string;
  const curto = randomUUID().slice(0, 8);
  try {
    conversaId = await ensureConversation(admin, authz.org.orgId, contato.id, sessao.id);
  } catch {
    logger.warn("[commercial-orders.orcamento] conversa falhou", {
      organization_id: authz.org.orgId,
      order_id: pedido.id,
      motivo: "falha_documento",
    });
    return okPrivado({ ...payload, enviado: false, motivo: "falha_documento" }, { requestId });
  }

  // O nome que o CLIENTE vê é limpo (ORC-70027.pdf); o caminho no storage
  // continua único pelo hash, que é o que evita colisão com `upsert: false`.
  // A unicidade sai do path (media_filename), nunca do nome exibido.
  const nomeLimpo = nomeDoArquivoPdf(pedido.status, gerado.numero);
  const nomeDoArquivo = `${nomeLimpo.replace(/\.pdf$/, "")}-${curto}.pdf`;
  const caminhoFinal = `${authz.org.orgId}/${conversaId}/${nomeDoArquivo}`;
  const { error: erroUpload } = await admin.storage
    .from("whatsapp-media")
    .upload(caminhoFinal, gerado.pdf, { contentType: "application/pdf", upsert: false });
  if (erroUpload) {
    return okPrivado({ ...payload, enviado: false, motivo: "falha_documento" }, { requestId });
  }

  try {
    await sendMessageHandler(
      admin,
      { organization_id: authz.org.orgId, actor: { type: "user", id: authz.user.id }, requestId },
      {
        conversation_id: conversaId,
        type: "document",
        body: legenda,
        media_filename: nomeLimpo,
        media_storage_path: caminhoFinal,
        media_mime: "application/pdf",
        media_size_bytes: gerado.pdf.length,
        metadata: {
          origem: ehOrcamento ? "orcamento_pdf" : "pedido_pdf",
          order_id: pedido.id,
        },
      },
    );
  } catch {
    // Sem telefone no log (LGPD): org, pedido e o motivo do envio.
    logger.warn("[commercial-orders.orcamento] envio do PDF falhou", {
      organization_id: authz.org.orgId,
      order_id: pedido.id,
      motivo: "falha_envio",
    });
    return okPrivado({ ...payload, enviado: false, motivo: "falha_envio" }, { requestId });
  }

  return okPrivado(
    { ...payload, enviado: true, motivo: null, legenda_usada: legenda },
    { requestId },
  );
}
