/**
 * GET  /api/v1/shipments/[id]/orders — pedidos que ainda podem entrar nesta carga.
 * POST /api/v1/shipments/[id]/orders — põe pedido numa carga que já existe.
 *
 * A carga nasce com os pedidos escolhidos em `/expedicao/nova`, mas a doca não
 * para: chega pedido depois do romaneio impresso, e antes disto a única saída
 * era excluir a carga inteira e montar outra. Só vale com a carga em
 * `montando` — depois que o caminhão saiu, a lista de paradas é o que a rota
 * já leu e o motorista já recebeu; mexer nela seria reescrever a viagem.
 *
 * O GET serve à tela ("Adicionar pedido"): a mesma fila da nova carga, já sem
 * os que estão em outra carga, com cidade e valor para a pessoa reconhecer o
 * pedido sem abrir um por um.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import {
  carregarContatosDaEntrega,
  cidadeDaEntrega,
  nomeDaEntrega,
} from "@/lib/expedicao/endereco-da-entrega";
import { mensagemDePedidosSemEndereco } from "@/lib/expedicao/mensagem-endereco";
import { garantirDestinosDosPedidos } from "@/lib/rotas/destinos-do-banco";
import {
  enfileirarGeocodificacaoDeDestinos,
  type ClienteDaFila,
} from "@/lib/rotas/geocodificacao-fila";
import { STATUS_EMBARCAVEIS } from "@/lib/schemas/expedicao";
import { termosDeBusca } from "@/lib/api/busca";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * O que OCUPA o pedido: os mesmos estados do índice único parcial
 * `shipment_orders_order_ativo_unico`. Carga concluída/cancelada não ocupa —
 * o pedido já viajou e pode ser embarcado de novo se voltar.
 */
const STATUS_ATIVOS_NA_CARGA = ["na_carga", "em_rota"] as const;

type Params = { params: Promise<{ id: string }> };

const corpoSchema = z.object({
  order_ids: z.array(z.string().uuid()).min(1).max(200),
});

const listaQuerySchema = z.object({
  pagina: z.coerce.number().int().min(1).default(1),
  limite: z.coerce.number().int().min(1).max(200).default(50),
  busca: z.string().trim().max(120).optional(),
  status: z.enum([...STATUS_EMBARCAVEIS]).optional(),
});

const COLUNAS_PEDIDO =
  "id, numero, numero_mercos, cliente_nome, cliente_documento, contact_id, endereco_entrega, total_cents, status";

export async function GET(req: NextRequest, { params }: Params): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "shipments" });
  if (!authz.ok) return authz.response;

  const sp = req.nextUrl.searchParams;
  const parsed = listaQuerySchema.safeParse({
    pagina: sp.get("pagina") ?? undefined,
    limite: sp.get("limite") ?? undefined,
    busca: sp.get("busca") ?? undefined,
    status: sp.get("status") ?? undefined,
  });
  if (!parsed.success) {
    return fail("validation_failed", "pagina/limite/status inválidos (limite até 200).", 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }
  const { pagina, limite, busca, status } = parsed.data;
  const de = (pagina - 1) * limite;

  const { id } = await params;
  const supabase = await createClient();

  const { data: carga } = await supabase
    .from("shipments")
    .select("id, status")
    .eq("id", id)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();
  if (!carga) return fail("not_found", "Carga não encontrada.", 404, { requestId });
  const cargaStatus = (carga as unknown as { status: string }).status;
  if (cargaStatus !== "montando") {
    return ok(
      { carga_status: cargaStatus, pedidos: [], em_outra_rota: [], total: 0, pagina, limite },
      { requestId },
    );
  }

  // Quem já está numa carga ATIVA fica fora da lista paginada e é contado à parte.
  const { data: ocupadosRaw } = await supabase
    .from("shipment_orders")
    .select("order_id")
    .eq("organization_id", authz.org.orgId)
    .in("status", [...STATUS_ATIVOS_NA_CARGA]);
  const ocupados = [
    ...new Set(((ocupadosRaw ?? []) as unknown as { order_id: string }[]).map((o) => o.order_id)),
  ];

  const termos = busca ? termosDeBusca(busca) : [];

  let q = supabase
    .from("commercial_orders")
    .select(COLUNAS_PEDIDO, { count: "exact" })
    .eq("organization_id", authz.org.orgId)
    .in("status", [...STATUS_EMBARCAVEIS]);
  if (status) q = q.eq("status", status);

  // Uma palavra por `or=` (o PostgREST junta os repetidos com E), já sem os
  // caracteres que o `or=`/`ilike` tratam como sintaxe — ver `lib/api/busca.ts`.
  for (const termo of termos) {
    const filtros = [`cliente_nome.ilike.%${termo}%`, `endereco_entrega.ilike.%${termo}%`];
    const numero = /^\d{1,9}$/.test(termo) ? Number(termo) : null;
    if (numero) {
      filtros.push(`numero.eq.${numero}`, `numero_mercos.eq.${numero}`);
    }
    q = q.or(filtros.join(","));
  }
  if (ocupados.length > 0) q = q.not("id", "in", `(${ocupados.join(",")})`);

  const {
    data: pedidosData,
    count,
    error: erroPedidos,
  } = await q
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(de, de + limite - 1);
  if (erroPedidos) {
    return fail("internal_error", "Erro ao listar os pedidos da carga.", 500, { requestId });
  }
  const todosOsPedidos = (pedidosData ?? []) as unknown as Record<string, unknown>[];

  // O painel de disponíveis também nomeia quem NÃO pode entrar; a lista é
  // separada da paginada e mantém o shape antigo.
  let emOutraRota: Record<string, unknown>[] = [];
  if (ocupados.length > 0) {
    const { data: outraRota } = await supabase
      .from("commercial_orders")
      .select("id, numero, cliente_nome")
      .eq("organization_id", authz.org.orgId)
      .in("status", [...STATUS_EMBARCAVEIS])
      .in("id", ocupados);
    emOutraRota = (outraRota ?? []) as unknown as Record<string, unknown>[];
  }

  const contatos = await carregarContatosDaEntrega(supabase, authz.org.orgId, todosOsPedidos);

  return ok(
    {
      carga_status: "montando",
      pedidos: todosOsPedidos.map((p) => ({
        id: p.id,
        numero: p.numero,
        numero_mercos: p.numero_mercos ?? null,
        cliente_nome: nomeDaEntrega(
          { ...p, cliente_nome: p.cliente_nome as string | null },
          contatos,
        ),
        cidade: cidadeDaEntrega(p, contatos),
        endereco_entrega: (p.endereco_entrega as string | null) ?? null,
        total_cents: p.total_cents,
        status: p.status,
      })),
      em_outra_rota: emOutraRota.map((p) => ({
        id: p.id,
        numero: p.numero,
        cliente_nome: nomeDaEntrega(
          { ...p, cliente_nome: p.cliente_nome as string | null },
          contatos,
        ),
      })),
      total: count ?? todosOsPedidos.length,
      pagina,
      limite,
    },
    { requestId },
  );
}

export async function POST(req: NextRequest, { params }: Params): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "shipment_orders" });
  if (!authz.ok) return authz.response;

  const parsed = corpoSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", "Dados inválidos.", 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }

  const { id } = await params;
  const ids = [...new Set(parsed.data.order_ids)];
  const supabase = await createClient();

  const { data: carga } = await supabase
    .from("shipments")
    .select("id, numero, status")
    .eq("id", id)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();
  if (!carga) return fail("not_found", "Carga não encontrada.", 404, { requestId });
  const statusDaCarga = (carga as unknown as { status: string }).status;
  if (statusDaCarga !== "montando") {
    return fail(
      "validation_failed",
      "Só carga em montagem aceita pedido novo — a que já saiu tem a rota lida pelo motorista.",
      422,
      { requestId },
    );
  }

  // Elegibilidade um a um, antes de gravar qualquer coisa: carga pela metade
  // faria a pessoa achar que levou junto o que ficou para trás.
  const { data: pedidos } = await supabase
    .from("commercial_orders")
    .select("id, numero, status")
    .eq("organization_id", authz.org.orgId)
    .in("id", ids);
  const porId = new Map(
    ((pedidos ?? []) as unknown as { id: string; numero: number; status: string }[]).map((p) => [
      p.id,
      p,
    ]),
  );
  for (const orderId of ids) {
    const ped = porId.get(orderId);
    if (!ped) {
      return fail("validation_failed", "Um dos pedidos não existe.", 422, { requestId });
    }
    if (!(STATUS_EMBARCAVEIS as readonly string[]).includes(ped.status)) {
      return fail(
        "validation_failed",
        `Pedido PED-${String(ped.numero).padStart(4, "0")} está "${ped.status}" — só embarcável aprovado/concluído/faturado.`,
        422,
        { requestId },
      );
    }
  }
  const { data: jaEmCarga } = await supabase
    .from("shipment_orders")
    .select("order_id")
    .eq("organization_id", authz.org.orgId)
    .in("order_id", ids)
    // A MESMA regra do índice único parcial: entregue/devolvido/cancelado não
    // ocupa. Antes, a checagem olhava qualquer linha e o pedido que já viajou
    // ficava proibido para sempre.
    .in("status", [...STATUS_ATIVOS_NA_CARGA]);
  if (jaEmCarga && jaEmCarga.length > 0) {
    return fail("validation_failed", "Um dos pedidos já está em outra carga.", 409, { requestId });
  }

  const { data: ultimo } = await supabase
    .from("shipment_orders")
    .select("sequencia")
    .eq("shipment_id", id)
    .eq("organization_id", authz.org.orgId)
    .order("sequencia", { ascending: false })
    .limit(1)
    .maybeSingle();
  const base = (ultimo as unknown as { sequencia: number } | null)?.sequencia ?? 0;

  // O GATE antes de qualquer escrita: destino incompleto não entra na carga.
  // Chamar `garantirDestinos` aqui também evita inserir `shipment_orders` e
  // depois descobrir que o pedido não tem endereço.
  const {
    destinos,
    erro: erroDestinos,
    incompletos,
  } = await garantirDestinosDosPedidos(supabase, authz.org.orgId, ids);
  if (erroDestinos) {
    return fail("internal_error", erroDestinos, 500, { requestId });
  }
  if (incompletos.length > 0) {
    return fail(
      "validation_failed",
      mensagemDePedidosSemEndereco(incompletos),
      422,
      { requestId, details: { pedidos: incompletos } },
    );
  }

  const { data: inseridos, error: erroItens } = await supabase
    .from("shipment_orders")
    .insert(
      ids.map((orderId, i) => ({
        organization_id: authz.org.orgId,
        shipment_id: id,
        order_id: orderId,
        sequencia: base + i + 1,
        status: "na_carga",
        // 0362: guarda o status comercial do embarque para a devolução restaurar
        // o valor certo (faturado/concluído não viram "aprovado" ao sair).
        status_comercial_ao_embarcar: porId.get(orderId)?.status ?? null,
      })),
    )
    .select("id, order_id, sequencia");
  if (erroItens) {
    return fail("internal_error", "Erro ao pôr os pedidos na carga.", 500, { requestId });
  }

  // Destino já garantido acima; aqui só liga cada pedido ao seu snapshot.
  for (const [orderId, destinoId] of destinos) {
    await supabase
      .from("shipment_orders")
      .update({ destination_id: destinoId })
      .eq("shipment_id", id)
      .eq("order_id", orderId)
      .eq("organization_id", authz.org.orgId);
  }
  // Mesma fila da criação da carga: destino recém-criado não fica sem pino só
  // porque o pedido entrou depois do romaneio.
  await enfileirarGeocodificacaoDeDestinos(
    supabase as unknown as ClienteDaFila,
    authz.org.orgId,
    [...destinos.values()],
    requestId,
  );

  // Mesma regra da criação da carga: quem embarcou sai da fila de embarque.
  // Só avança (`in` com os status embarcáveis), nunca regride.
  await supabase
    .from("commercial_orders")
    .update({ status: "expedido" })
    .eq("organization_id", authz.org.orgId)
    .in("id", ids)
    .in("status", [...STATUS_EMBARCAVEIS]);

  await audit({
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    action: "shipment_order.added",
    resourceType: "shipments",
    resourceId: id,
    requestId,
  });

  // O aviso ao cliente NÃO sai aqui: o pedido entrou na carga, mas ela ainda
  // pode estar `montando`. O gatilho é o "Sair para rota" (`rota/iniciar`).

  return ok({ adicionados: inseridos ?? [], shipment_id: id }, { requestId, status: 201 });
}
