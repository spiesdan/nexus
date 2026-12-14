/**
 * POST /api/v1/invoices/[id]/carta-correcao — registra e TRANSMITE CC-e na nota autorizada.
 *
 * Só autorizada recebe carta (regra fiscal: sem autorização não há o que
 * corrigir). Texto de 15 a 1000 caracteres, no máximo 20 cartas por nota —
 * a sequência é a ordem de chegada.
 *
 * O evento nasce "registrada_local" e o retorno da SEFAZ entra como evento
 * NOVO (`carta_correcao_resultado`, 0378) — a trilha é append-only, a carta
 * original fica intacta. Sem sidecar/certificado ela continua local; o
 * POST de novo (ou a rota de retransmissão) tenta transmitir de novo sem criar
 * carta nova (a sequência não pode mudar).
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { montarMensagemCarta, carregarContextoSped, motivoDeNaoTransmitir } from "@/lib/fiscal/eventos";
import { relerNotaAntesDeAgir, temChaveParaConsultar } from "@/lib/fiscal/trava-de-consulta";
import { transmitirCartaRegistrada } from "@/lib/fiscal/transmissao";
import { cartaCorrecaoSchema, MAX_CARTAS_POR_NOTA } from "@/lib/schemas/fiscal";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "invoices" });
  if (!authz.ok) return authz.response;

  const parsed = cartaCorrecaoSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", "Correção inválida (15 a 1000 caracteres).", 422, { requestId });
  }

  const { id } = await params;
  const supabase = await createClient();

  const { data: nota } = await supabase
    .from("invoices")
    .select("id, status, numero, serie, chave_acesso")
    .eq("id", id)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();
  const atual = nota as unknown as { id: string; status: string; chave_acesso: string | null } | null;
  if (!atual) return fail("not_found", "Nota não encontrada.", 404, { requestId });
  if (atual.status !== "autorizada") {
    return fail("validation_failed", "Carta de correção só existe para nota autorizada.", 422, { requestId });
  }

  // ─── RELER ANTES DE TRANSMITIR ─────────────────────────────────────────
  //
  // A carta é append-only e a sequência não volta atrás (o #1205 fechou a
  // trilha): recusar DEPOIS do insert queimaria um número da CC-e e deixaria
  // na timeline uma carta que nunca foi ao fisco. Por isso a leitura vem
  // antes de qualquer escrita.
  //
  // A trava só entra quando há transmissão possível (emissor real, sidecar e
  // certificado + chave válida): sem configuração a carta continua sendo
  // registrada localmente, como até aqui.
  const chave = atual.chave_acesso;
  if (chave && temChaveParaConsultar(chave)) {
    const contexto = await carregarContextoSped(authz.org.orgId);
    const bloqueio = contexto
      ? motivoDeNaoTransmitir(contexto)
      : "Sem configuração fiscal para a organização.";
    if (contexto && !bloqueio) {
      const decisao = await relerNotaAntesDeAgir(contexto, chave, "carta_correcao");
      if (decisao.decisao === "recusar") {
        return fail(decisao.codigo, decisao.mensagem, decisao.status, { requestId });
      }
    }
  }

  const admin = createAdminClient();
  const { count } = await admin
    .from("fiscal_events")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", authz.org.orgId)
    .eq("invoice_id", id)
    .eq("tipo", "carta_correcao");
  const sequencia = (count ?? 0) + 1;
  if (sequencia > MAX_CARTAS_POR_NOTA) {
    return fail("validation_failed", "Nota já tem 20 cartas de correção (teto da SEFAZ).", 422, { requestId });
  }

  const mensagem = montarMensagemCarta(sequencia, parsed.data.correcao);
  const { data, error } = await admin
    .from("fiscal_events")
    .insert({
      organization_id: authz.org.orgId,
      invoice_id: id,
      tipo: "carta_correcao",
      status: "registrada_local",
      mensagem,
      created_by: authz.user.id,
    })
    .select("id, tipo, status, mensagem, protocolo, created_at")
    .single();

  if (error || !data) {
    return fail("internal_error", "Erro ao registrar a carta de correção.", 500, { requestId });
  }

  const eventoCriado = data as unknown as { id: string };
  const r = chave
    ? await transmitirCartaRegistrada(authz.org.orgId, eventoCriado.id, {
        chave,
        correcao: parsed.data.correcao,
        sequencia,
        atorUserId: authz.user.id,
      })
    : { evento: null, motivo: "Nota sem chave de acesso." };

  await audit({
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    action: "invoice.carta_correcao",
    resourceType: "invoices",
    resourceId: id,
    requestId,
  });

  // 201 = carta registrada (com ou sem transmissão); `motivo_transmissao`
  // explica o que faltou para quem foi ao fisco — a timeline lê o status.
  const eventoFinal = r.evento ?? (data as unknown as Record<string, unknown>);
  return ok({ ...eventoFinal, ...(r.motivo ? { motivo_transmissao: r.motivo } : {}) }, { requestId, status: 201 });
}
