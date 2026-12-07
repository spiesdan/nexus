/**
 * GET  /api/v1/shipments — cargas da organização ativa.
 * POST /api/v1/shipments — cria uma carga com pedidos (romaneio).
 *
 * Só pedido comprometido embarca (em_analise/aprovado/concluido/faturado/expedido):
 * rascunho é intenção, entregue/cancelado é passado. A rota confere um a um
 * e recusa a carga inteira no primeiro inelegível — carga parcial silenciosa
 * faria o expedidor achar que levou o que ficou para trás.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { mensagemDePedidosSemEndereco } from "@/lib/expedicao/mensagem-endereco";
import { garantirDestinosDosPedidos } from "@/lib/rotas/destinos-do-banco";
import {
  enfileirarGeocodificacaoDeDestinos,
  type ClienteDaFila,
} from "@/lib/rotas/geocodificacao-fila";
import {
  cargaCreateSchema,
  COLUNAS_DA_CARGA,
  STATUS_DA_CARGA,
  STATUS_EMBARCAVEIS,
} from "@/lib/schemas/expedicao";
import { createClient } from "@/lib/supabase/server";
import { termosDeBusca } from "@/lib/api/busca";

export const dynamic = "force-dynamic";

const listaQuerySchema = z.object({
  pagina: z.coerce.number().int().min(1).default(1),
  limite: z.coerce.number().int().min(1).max(200).default(50),
  busca: z.string().trim().max(120).optional(),
  status: z.string().trim().optional(),
});

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "shipments" });
  if (!authz.ok) return authz.response;

  const sp = req.nextUrl.searchParams;
  const parsed = listaQuerySchema.safeParse({
    pagina: sp.get("pagina") ?? undefined,
    limite: sp.get("limite") ?? undefined,
    busca: sp.get("busca") ?? undefined,
    status: sp.get("status") ?? undefined,
  });
  if (!parsed.success) {
    return fail("validation_failed", "pagina/limite inválidos (limite até 200).", 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }
  const { pagina, limite, busca, status } = parsed.data;
  const de = (pagina - 1) * limite;

  const supabase = await createClient();
  const termos = busca ? termosDeBusca(busca) : [];
  // A BUSCA PELO CLIENTE ENTRA PELA FK, NÃO POR `id.in.(todos os ids)`.
  //
  // Medido em produção (07/12/2026): esta rota coletava os `shipment_id` de
  // TODOS os pedidos cujo cliente casava com a busca e injetava a lista na URL
  // — mesmo defeito de 414 da lista de expedição. O embed `!inner` transforma
  // a FK em junção, e o `or` filtra o campo embutido sem mandar id nenhum. A
  // carga SEM pedidos não aparece na busca por cliente (o embed inner a
  // exclui); ela continua na listagem sem busca — trade-off declarado para
  // não haver teto.
  let q = supabase
    .from("shipments")
    .select(
      termos.length > 0
        ? `${COLUNAS_DA_CARGA}, shipment_orders!inner(commercial_orders!inner(cliente_nome))`
        : COLUNAS_DA_CARGA,
      { count: "exact" },
    )
    .eq("organization_id", authz.org.orgId);

  if (status && (STATUS_DA_CARGA as readonly string[]).includes(status)) {
    q = q.eq("status", status);
  }

  // Busca no servidor: número/placa/motorista e o cliente dos pedidos da carga.
  // Cada palavra é uma condição `or=` própria (o PostgREST as junta com E), e
  // `termosDeBusca` garante que vírgula/parêntese/curinga não virem sintaxe.
  for (const termo of termos) {
    const filtros = [
      `placa.ilike.%${termo}%`,
      `motorista_nome.ilike.%${termo}%`,
      `shipment_orders.commercial_orders.cliente_nome.ilike.%${termo}%`,
    ];
    const numero = /^\d{1,9}$/.test(termo) ? Number(termo) : null;
    if (numero) filtros.push(`numero.eq.${numero}`);
    q = q.or(filtros.join(","));
  }

  const { data, count, error } = await q
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(de, de + limite - 1);
  if (error) return fail("internal_error", "Erro ao listar as cargas.", 500, { requestId });

  // O embed é só o meio de filtrar; a resposta mantém o contrato de cargas.
  const linhas = ((data ?? []) as unknown as (Record<string, unknown> & {
    shipment_orders?: unknown;
  })[]).map(({ shipment_orders: _pedidos, ...carga }) => carga);

  return ok(linhas, {
    requestId,
    meta: { total: count ?? linhas.length, pagina, limite },
  });
}

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "shipments" });
  if (!authz.ok) return authz.response;

  const parsed = cargaCreateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", "Dados inválidos.", 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }
  const entrada = parsed.data;
  const ids = [...new Set(entrada.order_ids)];

  const supabase = await createClient();

  // O que o Mercos mudou nos pedidos da carga — preenchido quando há
  // pedidos embarcáveis (o diff vem do `commercial_orders.mercos_ultima_mudanca`,
  // gravado pela revisão do Mercos). Vazio quando a carga nasce sem pedidos.
  const mudancas: Array<{
    numero: number;
    mercos_ultima_mudanca: { em: string; campos: Array<{ campo: string; de: string | number | null; para: string | number | null }> } | null;
  }> = [];

  // 0362: status comercial de cada pedido no instante do embarque. Vive fora do
  // bloco de elegibilidade porque o insert dos itens usa este mapa depois.
  const statusComercialPorPedido = new Map<string, string>();

  // Elegibilidade + existência, um a um, antes de criar qualquer coisa.
  if (ids.length > 0) {
    const { data: pedidos, error } = await supabase
      .from("commercial_orders")
      .select("id, numero, status, mercos_ultima_mudanca")
      .eq("organization_id", authz.org.orgId)
      .in("id", ids);
    if (error) return fail("internal_error", "Erro ao ler os pedidos.", 500, { requestId });
    const porId = new Map((pedidos ?? []).map((p) => [(p as unknown as { id: string }).id, p]));
    for (const [idDoPedido, pedido] of porId) {
      statusComercialPorPedido.set(idDoPedido, (pedido as unknown as { status: string }).status);
    }
    for (const pid of ids) {
      const ped = porId.get(pid) as unknown as { numero: number; status: string } | undefined;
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
    // Já embarcado em outra carga?
    // Mesma regra do índice parcial `shipment_orders_order_ativo_unico`:
    // carga CONCLUÍDA não ocupa — o pedido já viajou e pode voltar à fila.
    const STATUS_ATIVOS_NA_CARGA = ["na_carga", "em_rota"] as const;
    const { data: ocupados } = await supabase
      .from("shipment_orders")
      .select("order_id")
      .eq("organization_id", authz.org.orgId)
      .in("order_id", ids)
      .in("status", [...STATUS_ATIVOS_NA_CARGA]);
    if (ocupados && ocupados.length > 0) {
      return fail("validation_failed", "Um dos pedidos já está em outra carga.", 409, { requestId });
    }

    // O QUE O MERCOS MUDOU NOS PEDIDOS DA CARGA — a revisão guarda o último diff
    // aplicado em `commercial_orders.mercos_ultima_mudanca`. Quem embarca um
    // pedido que já foi revisado com mudança precisa ver o aviso: a carga nasce
    // lendo os itens atuais, mas a pessoa que gera a carga precisa saber que o
    // romaneio que vai imprimir reflete uma alteração (itens/cliente/endereço).
    mudancas.push(
      ...((pedidos ?? []) as unknown as Array<{
        numero: number;
        mercos_ultima_mudanca: { em: string; campos: Array<{ campo: string; de: string | number | null; para: string | number | null }> } | null;
      }>)
        .filter((p) => p.mercos_ultima_mudanca != null)
        .map((p) => ({ numero: p.numero, mercos_ultima_mudanca: p.mercos_ultima_mudanca })),
    );
  }

  // O GATE DE ENDEREÇO ANTES DE NUMERAR.
  //
  // A carga só consome número quando vai existir de fato. Antes, a numeração
  // vinha primeiro e uma tentativa recusada por endereço queimava a sequência
  // (medido em 07/12/2026: 64 a 74 números perdidos). O destino nasce aqui —
  // ele é reutilizável pela chave e não pertence à carga.
  let destinos = new Map<string, string>();
  if (ids.length > 0) {
    const { destinos: criados, erro: erroDestinos, incompletos } = await garantirDestinosDosPedidos(
      supabase,
      authz.org.orgId,
      ids,
    );
    if (erroDestinos) {
      return fail("internal_error", erroDestinos, 500, { requestId });
    }
    if (incompletos.length > 0) {
      // Pedido sem logradouro + cidade/CEP não entra na carga: a resposta nomeia
      // o campo que falta e NENHUM número é consumido (não há carga a desfazer).
      return fail(
        "validation_failed",
        mensagemDePedidosSemEndereco(incompletos),
        422,
        { requestId, details: { pedidos: incompletos } },
      );
    }
    destinos = criados;
  }

  const { data: numero, error: erroNumero } = await supabase.rpc("fn_proximo_numero_carga", {
    p_org: authz.org.orgId,
  });
  if (erroNumero || typeof numero !== "number") {
    return fail("internal_error", "Erro ao numerar a carga.", 500, { requestId });
  }

  const { data: carga, error: erroCarga } = await supabase
    .from("shipments")
    .insert({
      organization_id: authz.org.orgId,
      numero,
      placa: entrada.placa || null,
      veiculo_tipo: entrada.veiculo_tipo ?? null,
      motorista_nome: entrada.motorista_nome ?? null,
      status: "montando",
      created_by: authz.user.id,
    })
    .select(COLUNAS_DA_CARGA)
    .single();

  if (erroCarga || !carga) {
    return fail("internal_error", "Erro ao salvar a carga.", 500, { requestId });
  }
  const cargaId = (carga as unknown as { id: string }).id;

  if (ids.length > 0) {
    const { error: erroItens } = await supabase.from("shipment_orders").insert(
      ids.map((order_id, i) => ({
        organization_id: authz.org.orgId,
        shipment_id: cargaId,
        order_id,
        sequencia: i + 1,
        status: "na_carga",
        // 0362: o status comercial que o pedido tinha AQUI é o que a devolução
        // restaura. Sem ele, um `faturado` voltava da carga como `aprovado`.
        status_comercial_ao_embarcar: statusComercialPorPedido.get(order_id) ?? null,
      })),
    );
    if (erroItens) {
      await supabase.from("shipments").delete().eq("id", cargaId);
      return fail("internal_error", "Erro ao embarcar os pedidos.", 500, { requestId });
    }
    // O destino (snapshot do endereço efetivo) já foi garantido antes de a
    // carga nascer; aqui só liga cada item ao seu destino.
    for (const [orderId, destinoId] of destinos) {
      await supabase
        .from("shipment_orders")
        .update({ destination_id: destinoId })
        .eq("shipment_id", cargaId)
        .eq("order_id", orderId)
        .eq("organization_id", authz.org.orgId);
    }
    // A FILA (assíncrona): endereço completo e pino refazível entram no dreno
    // do cron; a tela não espera o Nominatim para a carga abrir.
    await enfileirarGeocodificacaoDeDestinos(
      supabase as unknown as ClienteDaFila,
      authz.org.orgId,
      [...destinos.values()],
      requestId,
    );
    // Quem embarcou sai da fila: avança para `expedido`, e a lista de
    // "aguardando embarque" (só aprovado/concluído/faturado) deixa de mostrá-lo.
    // Só avança — nunca regride: se o pedido mudou de status na concorrência,
    // o filtro protege.
    await supabase
      .from("commercial_orders")
      .update({ status: "expedido" })
      .eq("organization_id", authz.org.orgId)
      .in("id", ids)
      .in("status", [...STATUS_EMBARCAVEIS]);
  }

  await audit({
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    action: "shipment.created",
    resourceType: "shipments",
    resourceId: cargaId,
    requestId,
  });

  // O aviso ao cliente NÃO sai aqui: o pedido embarcou, mas o caminhão ainda
  // está na doca. Quem avisa é o "Sair para rota" (`rota/iniciar`), quando a
  // carga vira `em_rota` — ver `lib/expedicao/aviso-de-carga.ts`.

  // O que o Mercos mudou nos pedidos embarcados: a tela de montagem usa isso
  // para o balão de aviso ("o que mudou") antes de o operador imprimir o
  // romaneio — a impressão não pode sair com a versão antiga sem ninguém saber.
  const resposta: Record<string, unknown> = {
    ...(carga as unknown as Record<string, unknown>),
    numero,
  };
  if (mudancas.length > 0) resposta.mudancas = mudancas;

  return ok(resposta, { requestId, status: 201 });
}
