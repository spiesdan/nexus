/**
 * GET   /api/v1/shipments/[id] — a carga com os pedidos em ordem de rota.
 * PATCH /api/v1/shipments/[id] — muda status/veículo/motorista.
 *         Sair de `montando` para `em_rota` exige tudo separado (0240) e
 *         vira os itens para `em_rota` junto; concluir exige zero
 *         pendência (tudo entregue ou devolvido).
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { roleAtLeast } from "@/lib/auth/types";
import { logger } from "@/lib/logger";
import {
  carregarContatosDaEntrega,
  cidadeDaEntrega,
  enderecoDaEntrega,
  nomeDaEntrega,
} from "@/lib/expedicao/endereco-da-entrega";
import { cargaPatchSchema, COLUNAS_DA_CARGA } from "@/lib/schemas/expedicao";
import { qtdNaoSeparados } from "@/lib/entregas/separacao";
import { camposDeEquipeFaltando, mensagemEquipeFaltando } from "@/lib/expedicao/equipe";
import { carregarGateGoogleDaCarga, mensagemBloqueioGoogle } from "@/lib/expedicao/google-checks";
import { coletarEmLotes } from "@/lib/supabase/consultas-em-lote";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

async function detalhe(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  id: string,
) {
  const { data: carga, error: erroCarga } = await supabase
    .from("shipments")
    .select(COLUNAS_DA_CARGA)
    .eq("id", id)
    .eq("organization_id", orgId)
    .single();
  if (erroCarga || !carga) return { erro: true as const };

  const { data: itens, error: erroItens } = await supabase
    .from("shipment_orders")
    .select("id, order_id, sequencia, status, separado_em, reconferir_em, reconferir_motivo")
    .eq("shipment_id", id)
    .eq("organization_id", orgId)
    .order("sequencia");
  if (erroItens) return { erro: true as const };

  const ids = (itens ?? []).map((i) => (i as unknown as { order_id: string }).order_id);

  /**
   * TRÊS ONDAS, NÃO SEIS ROUND-TRIPS.
   *
   * `commercial_orders`, `shipment_proofs` e `financial_receivables` dependem
   * só do que já está em memória (ids e o id da carga), então saem juntas. Os
   * contatos vêm depois porque dependem dos pedidos. O número de queries é o
   * mesmo; o que cai é a soma sequencial entre elas — medido na ficha, que é
   * a tela que o dono viu em "Carregando a carga…".
   */
  const [{ data: pedidosDb }, { data: provas }, { data: recebiveis }] = await Promise.all([
    ids.length > 0
      ? coletarEmLotes<Record<string, unknown>>(ids, (lote) =>
          supabase
            .from("commercial_orders")
            .select(
              "id, numero, cliente_nome, endereco_entrega, contact_id, cliente_documento, total_cents, status",
            )
            .eq("organization_id", orgId)
            .in("id", lote),
        )
      : Promise.resolve({ data: [] as Record<string, unknown>[], error: null }),
    supabase
      .from("shipment_proofs")
      .select("order_id")
      .eq("shipment_id", id)
      .eq("organization_id", orgId),
    ids.length > 0
      ? coletarEmLotes<{ order_id: string; valor_original_cents: number }>(ids, (lote) =>
          supabase
            .from("financial_receivables")
            .select("order_id, valor_original_cents")
            .eq("organization_id", orgId)
            .in("order_id", lote)
            .eq("status", "pago"),
        )
      : Promise.resolve({ data: [] as { order_id: string; valor_original_cents: number }[], error: null }),
  ]);

  let pedidos: Record<string, unknown> = {};
  if (ids.length > 0) {
    const linhas = (pedidosDb ?? []) as unknown as (Record<string, unknown> & {
      id: string;
      endereco_entrega: string | null;
      contact_id: string | null;
      cliente_documento: string | null;
    })[];
    // O pedido raramente guarda o endereço; o cadastro do cliente quase sempre.
    // Resolver aqui é o que faz a parada mostrar o destino — e o mapa abrir.
    const contatos = await carregarContatosDaEntrega(supabase, orgId, linhas);
    pedidos = Object.fromEntries(
      linhas.map((p) => [
        p.id,
        {
          ...p,
          // A ficha da carga mostra o mesmo que o papel: nome do cadastro e
          // endereço resolvido, não a foto congelada no pedido.
          cliente_nome: nomeDaEntrega(
            { ...p, cliente_nome: p.cliente_nome as string | null },
            contatos,
          ),
          endereco_entrega: enderecoDaEntrega(p, contatos),
          cidade_entrega: cidadeDaEntrega(p, contatos),
        },
      ]),
    );
  }
  const comProva = new Set(
    ((provas ?? []) as unknown as { order_id: string }[]).map((p) => p.order_id),
  );

  // Pago antecipado por pedido (recebível quitado antes da rota): alimenta o
  // "a cobrar" dos cards e do fechamento — uma busca para a carga inteira.
  const pagoPorPedido: Record<string, number> = {};
  for (const r of (recebiveis ?? []) as unknown as {
    order_id: string;
    valor_original_cents: number;
  }[]) {
    pagoPorPedido[r.order_id] = (pagoPorPedido[r.order_id] ?? 0) + r.valor_original_cents;
  }

  return {
    carga,
    itens: (itens ?? []).map((i) => {
      const r = i as unknown as {
        id: string;
        order_id: string;
        sequencia: number;
        status: string;
        separado_em: string | null;
        reconferir_em: string | null;
        reconferir_motivo: string | null;
      };
      return {
        ...r,
        pedido: pedidos[r.order_id] ?? null,
        tem_comprovante: comProva.has(r.order_id),
        pago_cents: pagoPorPedido[r.order_id] ?? 0,
      };
    }),
  };
}

export async function GET(_req: NextRequest, { params }: Params): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "shipments" });
  if (!authz.ok) return authz.response;

  const { id } = await params;
  const supabase = await createClient();
  const d = await detalhe(supabase, authz.org.orgId, id);
  if ("erro" in d) return fail("not_found", "Carga não encontrada.", 404, { requestId });
  return ok(d, { requestId });
}

export async function PATCH(req: NextRequest, { params }: Params): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "shipments" });
  if (!authz.ok) return authz.response;

  const parsed = cargaPatchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", "Dados inválidos.", 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }
  if (Object.keys(parsed.data).length === 0) {
    return fail("validation_failed", "Nada para atualizar.", 422, { requestId });
  }

  const { id } = await params;
  const supabase = await createClient();

  const antes = await detalhe(supabase, authz.org.orgId, id);
  if ("erro" in antes) return fail("not_found", "Carga não encontrada.", 404, { requestId });
  const statusAtual = (antes.carga as unknown as { status: string }).status;

  /**
   * CARGA CONCLUÍDA ACEITA SÓ A EQUIPE — motorista, veículo e placa.
   *
   * O dono precisa corrigir quem dirigiu/qual veículo DEPOIS de concluir; hoje
   * a ficha é somente leitura. A porta é estreita de propósito: nada de status,
   * pedidos, valores ou estoque. Exige o mesmo nível do fechamento (manager+),
   * porque a carga concluída é o histórico que o romaneio e o financeiro leem.
   */
  const CAMPOS_DA_EQUIPE = new Set(["placa", "veiculo_tipo", "motorista_nome"]);
  if (statusAtual === "concluida") {
    const ehGerente = authz.user.is_platform_admin || roleAtLeast(authz.org.role, "manager");
    if (!ehGerente) {
      return fail("forbidden_role", "Editar carga concluída exige gerente.", 403, { requestId });
    }
    const foraDaEquipe = Object.keys(parsed.data).filter((campo) => !CAMPOS_DA_EQUIPE.has(campo));
    if (foraDaEquipe.length > 0) {
      return fail(
        "validation_failed",
        "Carga concluída só aceita motorista, veículo e placa.",
        422,
        { requestId, details: { campos: foraDaEquipe } },
      );
    }
  }

  // Regras de transição (a máquina é pequena e mora aqui, legível):
  // - sair de montando para em_rota: exige tudo separado e vira os itens junto;
  // - concluir: só sem pendência (na_carga/em_rota abertos);
  // - carga concluída/cancelada não reabre (histórico não se reescreve).
  if (parsed.data.status) {
    if (statusAtual === "concluida" || statusAtual === "cancelada") {
      return fail("validation_failed", "Carga encerrada não muda de status.", 422, { requestId });
    }
    // ─── em_rota NÃO VOLTA ────────────────────────────────────────────────
    //
    // A carga já saiu, os clientes foram avisados e os pedidos viraram
    // `em_rota`. Rebaixar para `montando` deixaria o banco dizendo "montando"
    // com o caminhão na rua — e o PATCH aceitava isso de qualquer `agent`.
    // Cancelar uma rota em andamento é decisão de gerente.
    if (statusAtual === "em_rota" && parsed.data.status === "montando") {
      return fail("validation_failed", "Rota em andamento não volta para 'montando'.", 422, {
        requestId,
      });
    }
    if (
      statusAtual === "em_rota" &&
      parsed.data.status === "cancelada" &&
      !authz.user.is_platform_admin &&
      !roleAtLeast(authz.org.role, "manager")
    ) {
      return fail("forbidden_role", "Cancelar uma rota em andamento exige gerente.", 403, {
        requestId,
      });
    }
    if (parsed.data.status === "em_rota" && statusAtual === "montando") {
      // Mesma pré-condição do POST /rota/iniciar: o ato de pôr a carga na rua
      // exige motorista; a placa é opcional. Não há formato novo nem UUID.
      const faltandoEquipe = camposDeEquipeFaltando(
        antes.carga as unknown as { motorista_nome?: string | null },
      );
      if (faltandoEquipe.length > 0) {
        return fail("validation_failed", mensagemEquipeFaltando(), 422, {
          requestId,
          details: { campos: faltandoEquipe },
        });
      }
      // Conferência §49 (mesma regra do iniciar — ver lib/entregas/separacao).
      const naoSeparados = qtdNaoSeparados(antes.itens);
      if (naoSeparados > 0) {
        return fail(
          "validation_failed",
          `${naoSeparados} pedido(s) ainda sem separação/conferência.`,
          422,
          { requestId },
        );
      }
      // Gate Google Maps (0388): mesma régua de `/rota/iniciar`. Só ao sair de
      // `montando`; carga já em rota não é reavaliada.
      const { gate: gateGoogle } = await carregarGateGoogleDaCarga(supabase, authz.org.orgId, id);
      if (gateGoogle.erro_consulta) {
        return fail("internal_error", gateGoogle.erro_consulta, 500, { requestId });
      }
      if (!gateGoogle.liberado) {
        return fail("validation_failed", mensagemBloqueioGoogle(gateGoogle), 422, {
          requestId,
          details: { google_checks: gateGoogle },
        });
      }
    }
    if (parsed.data.status === "concluida") {
      // em_atendimento é pendência: chegou ≠ entregue.
      const pendentes = antes.itens.filter((i) =>
        ["na_carga", "em_rota", "em_atendimento"].includes(i.status),
      );
      if (pendentes.length > 0) {
        return fail(
          "validation_failed",
          `${pendentes.length} pedido(s) ainda sem desfecho (entregue ou devolvido).`,
          422,
          { requestId },
        );
      }
    }
  }

  const { data, error } = await supabase
    .from("shipments")
    .update(parsed.data)
    .eq("id", id)
    .eq("organization_id", authz.org.orgId)
    .select(COLUNAS_DA_CARGA)
    .single();

  if (error || !data) return fail("not_found", "Carga não encontrada.", 404, { requestId });

  if (parsed.data.status === "em_rota" && statusAtual === "montando") {
    await supabase
      .from("shipment_orders")
      .update({ status: "em_rota" })
      .eq("shipment_id", id)
      .eq("organization_id", authz.org.orgId)
      .eq("status", "na_carga");
  }

  await audit({
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    action: "shipment.updated",
    resourceType: "shipments",
    resourceId: id,
    requestId,
    metadata: {
      status_antes: statusAtual,
      status_depois: (parsed.data.status as string | undefined) ?? statusAtual,
      campos: Object.keys(parsed.data),
      // O QUÊ mudou, com valor: a equipe da carga concluída é o caso em que a
      // auditoria precisa dizer mais que "motorista_nome".
      // `{ de, para }` com o valor ANTIGO que já está em memória (`antes`): a
      // auditoria precisa dizer o que mudou, não só o valor final.
      alteracoes: Object.fromEntries(
        Object.entries(parsed.data)
          .filter(([campo]) => CAMPOS_DA_EQUIPE.has(campo))
          .map(([campo, para]) => [
            campo,
            {
              de: (antes.carga as unknown as Record<string, unknown>)[campo] ?? null,
              para,
            },
          ]),
      ),
    },
  });

  return ok(data, { requestId });
}

export async function DELETE(_req: NextRequest, { params }: Params): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "shipments" });
  if (!authz.ok) return authz.response;
  const { id } = await params;

  const supabase = await createClient();
  const antes = await detalhe(supabase, authz.org.orgId, id);
  if ("erro" in antes) return fail("not_found", "Carga não encontrada.", 404, { requestId });
  const statusAtual = (antes.carga as unknown as { status: string }).status;
  // Histórico não se apaga: concluída/cancelada ficam para auditoria.
  if (statusAtual === "concluida" || statusAtual === "cancelada") {
    return fail("validation_failed", "Carga encerrada não pode ser excluída.", 422, { requestId });
  }

  // Os itens caem juntos (FK on delete cascade) — mas os PEDIDOS não "voltam
  // sozinhos". Criar a carga os levou para `expedido` (`shipments/route.ts`) e
  // a fila de embarque só lê `aprovado`/`concluido`/`faturado`: sem a devolução explícita
  // abaixo, excluir a carga deixava os pedidos invisíveis nas DUAS telas — nem
  // na carga, nem na fila. Este comentário afirmava o contrário e estava errado
  // desde a 0214.
  const { data: itensDaCarga } = await supabase
    .from("shipment_orders")
    .select("order_id, status_comercial_ao_embarcar")
    .eq("shipment_id", id)
    .eq("organization_id", authz.org.orgId);
  const itens = (itensDaCarga ?? []) as Array<{
    order_id: string;
    status_comercial_ao_embarcar: string | null;
  }>;
  const idsDosPedidos = itens.map((i) => i.order_id);

  // 0362: cada pedido volta para o status que tinha ao embarcar. Uma carga pode
  // misturar `faturado` e `aprovado`; um único update fixo apagava essa
  // diferença. Carga legada (coluna NULL) cai no `aprovado` de antes.
  const porStatusDeVolta = new Map<string, string[]>();
  for (const item of itens) {
    const status = item.status_comercial_ao_embarcar ?? "aprovado";
    const lista = porStatusDeVolta.get(status) ?? [];
    lista.push(item.order_id);
    porStatusDeVolta.set(status, lista);
  }

  const { error } = await supabase
    .from("shipments")
    .delete()
    .eq("id", id)
    .eq("organization_id", authz.org.orgId);
  if (error) return fail("internal_error", "Erro ao excluir a carga.", 500, { requestId });

  // De volta para a fila. Só `expedido` regride: um pedido que já seguiu para
  // `entregue` (ou que outra carga pegou no meio do caminho) não é desfeito —
  // a exclusão devolve o que ESTA carga tinha levado.
  let devolvidos = 0;
  for (const [statusDeVolta, ids] of porStatusDeVolta) {
    const { data: voltaram, error: erroVolta } = await supabase
      .from("commercial_orders")
      .update({ status: statusDeVolta })
      .eq("organization_id", authz.org.orgId)
      .in("id", ids)
      .eq("status", "expedido")
      .select("id");
    if (erroVolta) {
      logger.error("Carga excluída, mas os pedidos não voltaram para a fila", {
        organizationId: authz.org.orgId,
        shipmentId: id,
        pedidos: idsDosPedidos.length,
        status_de_volta: statusDeVolta,
        requestId,
      });
      return fail(
        "internal_error",
        "A carga foi excluída, mas os pedidos não voltaram para a fila de embarque. Abra-os e reenvie.",
        500,
        { requestId },
      );
    }
    devolvidos += (voltaram ?? []).length;
  }

  await audit({
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    action: "shipment.deleted",
    resourceType: "shipments",
    resourceId: id,
    requestId,
  });

  return ok({ id, pedidos_devolvidos: devolvidos }, { requestId });
}
