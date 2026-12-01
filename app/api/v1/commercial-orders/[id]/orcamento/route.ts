import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { assinarOrcamento } from "@/lib/comercial/orcamento-link";
import { gerarOrcamentoPdf } from "@/lib/comercial/orcamento-pdf";
import { normalizaTelefone } from "@/lib/contacts/csv";
import { env } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/**
 * GERA O ORÇAMENTO EM PDF E O LINK — sem enviar nada pelo nosso WhatsApp.
 *
 * A decisão do dono (01/12/2026) mudou o requisito: "Enviar por WhatsApp" NÃO
 * usa a sessão conectada da organização. O operador gera o PDF, baixa o
 * arquivo e abre a conversa no WhatsApp DELE (wa.me); ele mesmo anexa. Isto
 * substitui o envio por `sendMessageHandler`/`enviarParaProspect`, que saía da
 * sessão do tenant — e não pode voltar: nada aqui toca o canal, conversa ou fila
 * de envio.
 *
 * A rota devolve o PDF em base64 e o telefone normalizado. Quem monta a
 * mensagem e abre a aba é a tela, com o clique do operador — o navegador
 * bloqueia `window.open` fora de gesto, e a tela sabe avisar quando isso
 * acontece.
 *
 * Só pedido no estágio de orçamento (`rascunho`/`em_analise`) ganha link: um
 * pedido já faturado não é proposta, é documento fiscal.
 */
export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "commercial_orders" });
  if (!authz.ok) return authz.response;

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

  // O contato é lido para a tela saber se pode abrir o wa.me. Normalizar aqui,
  // com a regra da casa, evita o `wa.me/49…` sem DDI — que disca para outro país.
  let telefone: string | null = null;
  let temContato = false;
  if (pedido.contact_id) {
    const { data: contatoDb } = await admin
      .from("contacts")
      .select("id, phone_number")
      .eq("id", pedido.contact_id)
      .eq("organization_id", authz.org.orgId)
      .maybeSingle();
    const c = contatoDb as unknown as { id: string; phone_number: string | null } | null;
    if (c) {
      temContato = true;
      telefone = c.phone_number ? normalizaTelefone(c.phone_number) : null;
    }
  }

  // A geração do PDF mora em `gerarOrcamentoPdf` (lib/comercial/orcamento-pdf):
  // os mesmos módulos da rota /pdf e nenhum toque em WhatsApp. O envio, quando
  // o canal for decidido, é que vai chamar a mesma função.
  // Leitura pelo client de sessão (RLS da organização), não pelo service role.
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

  return ok(
    {
      url,
      numero: gerado.numero,
      nome_empresa: gerado.nomeEmpresa,
      telefone,
      pdf_base64: gerado.pdf.toString("base64"),
      pdf_nome: `orcamento-${gerado.numero}.pdf`,
      // A tela decide o que dizer: sem cliente/telefone ela não abre aba.
      motivo: temContato ? (telefone ? null : "sem_telefone") : "sem_cliente",
    },
    { requestId },
  );
}
