/**
 * POST /api/v1/fiscal-events/[id]/retransmitir — reenvia uma carta de correção registrada.
 *
 * A sequência da CC-e é a ordem de chegada (teto 20): não dá para "criar de
 * novo" quando a transmissão falha — o que se refaz é o MESMO evento, com a
 * MESMA sequência e a MESMA correção. Só carta de correção passa por aqui
 * (cancelamento se refaz reenviando o POST /cancel, que enxerga o estado);
 * evento já transmitido não retransmite.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { hashDaRequisicao, reservarIdempotencia } from "@/lib/api/idempotencia";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { carregarContextoSped, lerMensagemCarta, motivoDeNaoTransmitir } from "@/lib/fiscal/eventos";
import { pegarTravaDeRetransmissao } from "@/lib/fiscal/trava-de-retransmissao";
import { transmitirCartaRegistrada, type EventoCarta } from "@/lib/fiscal/transmissao";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "fiscal_events" });
  if (!authz.ok) return authz.response;

  const { id } = await params;
  const admin = createAdminClient();

  let reserva: Awaited<ReturnType<typeof reservarIdempotencia>> | null = null;

  /** Qualquer falha depois da reivindicação libera a chave para retry. */
  const falhar = async (...args: Parameters<typeof fail>): Promise<Response> => {
    if (reserva?.estado === "livre") await reserva.abortar();
    return fail(...args);
  };

  const { data: evento } = await admin
    .from("fiscal_events")
    .select("id, invoice_id, tipo, status, mensagem, protocolo, created_at")
    .eq("id", id)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();
  const atual = evento as (EventoCarta & { invoice_id: string }) | null;
  if (!atual) return falhar("not_found", "Evento não encontrado.", 404, { requestId });
  if (atual.tipo !== "carta_correcao") {
    return falhar("validation_failed", "Só carta de correção é retransmitida por aqui.", 422, { requestId });
  }
  if (atual.status === "transmitida") {
    return falhar("state_conflict", "Carta já transmitida à SEFAZ — não se retransmite.", 409, { requestId });
  }

  // A configuração é checada ANTES de reservar a chave: sem emissor não há
  // retransmissão a fazer, e o clique duplo não pode deixar linha em
  // `idempotency_keys` nem na trilha fiscal. 422 e não 502: configuração
  // ausente é estado esperado, e a tela pinta `fiscal_nao_configurado` como
  // aviso. O 502 de cancel/importar-xmls é o sidecar fora do ar — falha de
  // serviço, não uma configuração que falta.
  const contexto = await carregarContextoSped(authz.org.orgId);
  const bloqueio = contexto
    ? motivoDeNaoTransmitir(contexto)
    : "Sem configuração fiscal para a organização.";
  if (bloqueio) {
    return fail("fiscal_nao_configurado", `Retransmissão não transmitida: ${bloqueio}`, 422, { requestId });
  }

  // D-03 — mesma chave devolve a MESMA carta transmitida; outro evento com a
  // mesma chave é 409. A sequência da CC-e não se recria: reusa a mesma linha.
  const chave = req.headers.get("Idempotency-Key")?.trim() || null;
  if (chave) {
    reserva = await reservarIdempotencia(admin, {
      orgId: authz.org.orgId,
      endpoint: "POST /api/v1/fiscal-events/[id]/retransmitir",
      chave,
      requestHash: hashDaRequisicao({ id }),
    });
    if (reserva.estado === "replay") {
      return ok(reserva.resposta.body, {
        requestId,
        status: 200,
        headers: { "Idempotency-Replayed": "true" },
      });
    }
    if (reserva.estado === "conflito") {
      return fail("idempotency_conflict", "Esta Idempotency-Key já foi usada com outra carta.", 409, { requestId });
    }
    if (reserva.estado === "em_andamento") {
      return fail("idempotency_in_progress", "A retransmissão com esta chave ainda está em andamento.", 409, { requestId });
    }
    if (reserva.estado === "erro") {
      return fail("internal_error", "Não foi possível reservar a chave de idempotência.", 500, { requestId });
    }
  }

  // A3 — uma transmissão por nota, mesmo com dois cliques/chaves/réplicas.
  // A trava é de SESSÃO e vive até o fim do request; sem serialização não há
  // como garantir que a segunda chamada não chegue à SEFAZ (573).
  const trava = await pegarTravaDeRetransmissao(atual.invoice_id);
  if (!trava.ok) {
    if (trava.motivo === "ocupado") {
      return falhar("conflict", "Outra retransmissão desta nota está em andamento.", 409, { requestId });
    }
    return falhar("unavailable", "Sem pool de banco para serializar a retransmissão (SUPABASE_DB_URL).", 503, {
      requestId,
    });
  }

  try {
  const carta = lerMensagemCarta(atual.mensagem);
  if (!carta) {
    return falhar("internal_error", "Mensagem da carta ilegível (sequência/correção ausentes).", 500, { requestId });
  }

  // Append-only: a carta original continua `registrada_local`; quem diz que a
  // transmissão aconteceu é o evento de resultado. Sem esta consulta, a tela
  // ofereceria "retransmitir" para sempre e a SEFAZ devolveria 573.
  const { data: resultados } = await admin
    .from("fiscal_events")
    .select("mensagem")
    .eq("organization_id", authz.org.orgId)
    .eq("invoice_id", atual.invoice_id)
    .eq("tipo", "carta_correcao_resultado")
    .eq("status", "transmitida");
  const jaTransmitida = ((resultados ?? []) as { mensagem: string | null }[]).some(
    (r) => lerMensagemCarta(r.mensagem ?? "")?.sequencia === carta.sequencia,
  );
  if (jaTransmitida) {
    return falhar("state_conflict", "Carta já transmitida à SEFAZ — não se retransmite.", 409, { requestId });
  }

  const { data: nota } = await admin
    .from("invoices")
    .select("status, chave_acesso")
    .eq("id", atual.invoice_id)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();
  const n = nota as { status: string; chave_acesso: string | null } | null;
  if (!n) return falhar("not_found", "Nota da carta não encontrada.", 404, { requestId });
  if (n.status !== "autorizada") {
    return falhar("validation_failed", `Nota ${n.status}: carta de correção só retransmite em nota autorizada.`, 422, { requestId });
  }
  if (!n.chave_acesso) {
    return falhar("validation_failed", "Nota sem chave de acesso.", 422, { requestId });
  }

  const r = await transmitirCartaRegistrada(
    authz.org.orgId,
    atual.id,
    {
      chave: n.chave_acesso,
      correcao: carta.correcao,
      sequencia: carta.sequencia,
      atorUserId: authz.user.id,
    },
    { recusarSemConfig: true },
  );

  // Defesa em profundidade: a configuração pode sumir entre a checagem acima e
  // a transmissão. Sem esta saída, a função gravaria um resultado
  // `registrada_local` — exatamente o evento repetido que este PR elimina.
  if (r.semConfig) {
    return falhar(
      "fiscal_nao_configurado",
      `Retransmissão não transmitida: ${r.motivo ?? "configuração fiscal ausente."}`,
      422,
      { requestId },
    );
  }
  const { evento: final, motivo } = r;

  await audit({
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    action: "invoice.carta_correcao",
    resourceType: "invoices",
    resourceId: atual.invoice_id,
    requestId,
  });

  if (!final) return falhar("internal_error", "Erro ao gravar o retorno da SEFAZ.", 500, { requestId });
  const resposta = { ...final, ...(motivo ? { motivo_transmissao: motivo } : {}) };
  if (reserva?.estado === "livre") await reserva.finalizar({ status: 200, body: resposta });
  return ok(resposta, { requestId });
  } finally {
    await trava.soltar();
  }
}
