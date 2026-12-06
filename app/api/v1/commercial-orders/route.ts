/**
 * GET  /api/v1/commercial-orders — pedidos comerciais da organização ativa.
 * POST /api/v1/commercial-orders — cria um pedido com itens.
 *
 * Os pedidos que a LOJA possui (tabela `commercial_orders`, 0208) — distintos
 * de `orders`, que é espelho da Nuvemshop. Escrita de `agent` para cima:
 * vendedor e IA criam pedido; viewer não.
 */
import { randomUUID } from "node:crypto";

import { condicaoAtivaExiste } from "@/lib/comercial/condicao-de-pagamento";
import { type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { COLUNAS_DO_PEDIDO, STATUS_DO_PEDIDO, pedidoCreateSchema } from "@/lib/schemas/pedidos";
import { filtrosOrDeBuscaDePedido } from "@/lib/comercial/busca-de-pedido";
import { criarPedidoComercial } from "@/lib/comercial/criar-pedido";
import {
  enfileirarGeocodificacaoDeContato,
  type ClienteDaFila,
} from "@/lib/rotas/geocodificacao-fila";
import { comNomeDoEmitente } from "@/lib/comercial/emitente";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

import { comMetricas } from "@/lib/observabilidade/rotas";
export const dynamic = "force-dynamic";

async function get(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "commercial_orders" });
  if (!authz.ok) return authz.response;

  const params = req.nextUrl.searchParams;
  const status = params.get("status")?.trim() ?? "";
  const busca = params.get("busca")?.trim() ?? "";
  const origem = params.get("origem")?.trim() ?? "";
  const contato = params.get("contact_id")?.trim() ?? "";
  // Drill-down "Pedidos por cidade": cidade/UF do CADASTRO do contato. A tela
  // manda o texto canônico da cidade; sem contato na cidade, a lista é vazia.
  const cidade = params.get("cidade")?.trim() ?? "";
  const uf = params.get("uf")?.trim().toUpperCase() ?? "";
  // Balde "Sem cidade" do widget: pedido sem contato ou contato sem cidade.
  const semCidade = params.get("sem_cidade") === "1";
  const condicao = params.get("condicao")?.trim() ?? "";
  const vendedor = params.get("vendedor_user_id")?.trim() ?? "";
  // Vendedor do Mercos sem usuário no CRM: o UUID fica nulo e o NOME sobrevive
  // em `vendedor_nome` ("VENDEDOR JB" — caso real medido em 21/10/2026). Quem
  // emite pelo canal carrega o nome; quem não tem usuário não tem UUID para
  // filtrar. Este parâmetro é o caminho do vendedor externo.
  const vendedorNome = params.get("vendedor_nome")?.trim() ?? "";
  const valorMin = Number(params.get("valor_min") ?? "") || 0;
  const valorMax = Number(params.get("valor_max") ?? "") || 0;
  // Janela de datas para drill-down do dashboard. Aceita dia (`YYYY-MM-DD`,
  // dia UTC) ou instante ISO (`YYYY-MM-DDTHH:mm`) — o dashboard calcula os
  // limites UTC exatos do dia no fuso da org e passa instantes.
  const de = params.get("de")?.trim() ?? "";
  const ate = params.get("ate")?.trim() ?? "";
  const DIA = /^\d{4}-\d{2}-\d{2}$/;
  const INSTANTE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:?\d{2})?$/;

  const supabase = await createClient();
  let q = supabase
    .from("commercial_orders")
    .select(COLUNAS_DO_PEDIDO)
    .eq("organization_id", authz.org.orgId);

  if (status !== "" && (STATUS_DO_PEDIDO as readonly string[]).includes(status)) {
    q = q.eq("status", status);
  }
  if (origem !== "") q = q.eq("origem", origem);
  if (contato !== "") q = q.eq("contact_id", contato);
  if (semCidade) {
    const { data: semCidade } = await supabase
      .from("contacts")
      .select("id")
      .eq("organization_id", authz.org.orgId)
      .or("cidade.is.null,cidade.eq.");
    const ids = (semCidade ?? []).map((c) => (c as { id: string }).id);
    q =
      ids.length > 0
        ? q.or(`contact_id.is.null,contact_id.in.(${ids.join(",")})`)
        : q.is("contact_id", null);
  } else if (cidade !== "") {
    let contatos = supabase
      .from("contacts")
      .select("id")
      .eq("organization_id", authz.org.orgId)
      .eq("cidade", cidade);
    if (uf !== "") contatos = contatos.eq("uf", uf);
    const { data: daCidade } = await contatos;
    const ids = (daCidade ?? []).map((c) => (c as { id: string }).id);
    q =
      ids.length > 0
        ? q.in("contact_id", ids)
        : q.eq("contact_id", "00000000-0000-0000-0000-000000000000");
  }
  if (condicao !== "") q = q.ilike("condicao_pagamento", `%${condicao}%`);
  if (vendedor !== "") q = q.eq("vendedor_user_id", vendedor);
  if (vendedorNome !== "") q = q.eq("vendedor_nome", vendedorNome);
  if (valorMin > 0) q = q.gte("total_cents", Math.round(valorMin * 100));
  if (valorMax > 0) q = q.lte("total_cents", Math.round(valorMax * 100));
  if (busca !== "") {
    // Número do pedido, nome ou documento — ver `lib/comercial/busca-de-pedido`.
    // Uma condição `or=` por palavra; o PostgREST junta as repetidas com E.
    for (const filtro of filtrosOrDeBuscaDePedido(busca)) q = q.or(filtro);
  }
  if (DIA.test(de)) q = q.gte("created_at", `${de}T00:00:00Z`);
  else if (INSTANTE.test(de)) q = q.gte("created_at", de);
  if (DIA.test(ate)) q = q.lt("created_at", `${ate}T23:59:59.999Z`);
  else if (INSTANTE.test(ate)) q = q.lt("created_at", ate);

  // A lista da tela é a mesma do Mercos: número do pedido, do maior para o
  // menor. `numero` é único por organização, então a ordem é total e o pedido
  // recém-criado aparece no topo. O filtro de período continua sendo por
  // `created_at` (o dia que o dono conta) — ele não decide a posição.
  const { data, error } = await q
    .order("numero", { ascending: false })
    .order("id", { ascending: false })
    .limit(200);

  if (error) return fail("internal_error", "Erro ao listar os pedidos.", 500, { requestId });
  // "Emitido por <nome>": a lista da tela refaz aqui a cada filtro, então o
  // nome nasce NESTA rota — não só no page server, senão o rótulo de origem
  // voltaria depois da primeira recarga.
  const linhas = (data ?? []) as unknown as Array<{
    created_by: string | null;
    vendedor_user_id: string | null;
  }>;
  return ok(await comNomeDoEmitente(linhas), { requestId });
}

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "commercial_orders" });
  if (!authz.ok) return authz.response;

  const parsed = pedidoCreateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", "Dados inválidos.", 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }
  const entrada = parsed.data;

  // Override de estoque/crédito é poder de `manager` para cima. O gate
  // canônico decide — a rota nunca compara rank na mão (anti-padrão "matriz
  // advisória", ver require-role.ts). O resultado vira `podeIgnorar` do
  // serviço (a tool de IA passa sempre false).
  let podeIgnorar = false;
  let podeIgnorarPreco = false;
  const ignorados = [
    entrada.ignorar_estoque ? "estoque" : null,
    entrada.ignorar_credito ? "credito" : null,
    entrada.ignorar_preco ? "preco" : null,
  ].filter((v): v is string => v !== null);
  const motivoOverride = (entrada.motivo_override ?? "").trim();

  if (ignorados.length > 0) {
    const mgr = await requireRole("manager", { requestId, resource: "commercial_orders" });
    if (!mgr.ok) {
      return fail("validation_failed", "Só gerente pode ignorar preço, estoque ou crédito.", 422, {
        requestId,
      });
    }
    podeIgnorar = entrada.ignorar_estoque || entrada.ignorar_credito;
    podeIgnorarPreco = entrada.ignorar_preco;
  }

  // DECISÃO 3 (20/11/2026): override exige MOTIVO. Sem ele, o gerente exerceria
  // poder invisível — a auditoria diria "alguém passou por cima" e mais nada.
  // A recusa vem como 422 de campo, no mesmo formato das outras validações.
  // O motivo é exigido para ESTOQUE e CRÉDITO (escopo da decisão 3). O
  // `ignorar_preco` nasceu na E.3 com o próprio rastro de tabela e segue sem
  // esta exigência — endurecê-lo aqui quebraria o fluxo já entregue.
  const exigeMotivo = entrada.ignorar_estoque || entrada.ignorar_credito;
  if (exigeMotivo && !motivoOverride) {
    return fail("validation_failed", "Informe o motivo do override.", 422, {
      requestId,
      details: { motivo_override: ["Obrigatório quando um limite é ignorado."] },
    });
  }

  const supabase = await createClient();

  // (f) A condição é texto no pedido, mas a borda não aceita rótulo inventado:
  // se vier preenchida, tem que existir ativa na organização. Vazio continua
  // permitido. O helper é o mesmo usado no PATCH — uma regra, duas portas.
  if (
    entrada.condicao_pagamento?.trim() &&
    !(await condicaoAtivaExiste(supabase, authz.org.orgId, entrada.condicao_pagamento))
  ) {
    return fail("invalid_condicao", "Condição de pagamento não cadastrada.", 422, { requestId });
  }

  const resultado = await criarPedidoComercial(
    supabase,
    createAdminClient(),
    {
      orgId: authz.org.orgId,
      userId: authz.user.id,
      podeIgnorar,
      podeIgnorarPreco,
    },
    entrada,
  );

  if (!resultado.ok) {
    const status =
      resultado.code === "validation_failed" ? 422 : resultado.code === "conflict" ? 409 : 500;
    return fail(
      resultado.code === "conflict"
        ? "conflict"
        : resultado.code === "validation_failed"
          ? "validation_failed"
          : "internal_error",
      resultado.message,
      status,
      {
        requestId,
        ...(resultado.details ? { details: resultado.details } : {}),
      },
    );
  }

  // Replay da sincronização offline (0263): nada foi criado, então não há
  // `commercial_order.created` para auditar — auditar de novo mentiria que
  // dois pedidos nasceram. O `ja_existia: true` é o rastro para quem chamou.
  if (resultado.ja_existia) {
    return ok(
      {
        ...resultado.pedido,
        aprovacao_necessaria: resultado.aprovacao_necessaria,
        ja_existia: true,
      },
      { requestId, status: 200 },
    );
  }

  await audit({
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    action: "commercial_order.created",
    resourceType: "commercial_orders",
    resourceId: (resultado.pedido as { id: string }).id,
    requestId,
  });

  // O RASTRO DO QUE FOI IGNORADO (decisão 3): quem, o quê e por quê. Só quando
  // o pedido NASCEU agora — um retry idempotente não aplicou override nenhum.
  if (ignorados.length > 0 && !resultado.ja_existia) {
    await audit({
      organizationId: authz.org.orgId,
      actorUserId: authz.user.id,
      action: "commercial_order.override",
      resourceType: "commercial_orders",
      resourceId: (resultado.pedido as { id: string }).id,
      requestId,
      metadata: { ignorados, motivo: motivoOverride },
    });
  }

  // O rastro do PEDIDO criado/importado: o contato dono do pedido entra na
  // fila para o cache de geocodificação (prefill da próxima carga). É evento
  // no `event_log`, não consulta no request — o vendedor não espera o mapa.
  const contatoDoPedido =
    ((resultado.pedido as { contact_id?: string | null }).contact_id ?? entrada.contact_id) || null;
  if (contatoDoPedido) {
    await enfileirarGeocodificacaoDeContato(
      supabase as unknown as ClienteDaFila,
      authz.org.orgId,
      contatoDoPedido,
      requestId,
    );
  }

  return ok(
    {
      ...resultado.pedido,
      aprovacao_necessaria: resultado.aprovacao_necessaria,
      ja_existia: false,
    },
    { requestId, status: 201 },
  );
}

export const GET = comMetricas("/api/v1/commercial-orders", get);
