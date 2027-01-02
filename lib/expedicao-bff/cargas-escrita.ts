/**
 * Cargas F1 — Recorte 2 (ESCRITA) do BFF do console.
 *
 * Espelha as regras das rotas legadas do Nexus (`POST /api/v1/shipments`,
 * `PATCH /api/v1/shipments/:id`, `GET/POST /api/v1/shipments/:id/orders` e
 * `DELETE /api/v1/shipments/:id/orders/:orderId`) usando os MESMOS helpers de
 * regra do servidor (`garantirDestinosDosPedidos`, `qtdNaoSeparados`,
 * `camposDeEquipeFaltando`, `carregarGateGoogleDaCarga`,
 * `fn_proximo_numero_carga`, `fn_remover_pedido_da_carga`). A autoridade
 * continua `shipments` / `shipment_orders` do schema Nexus; nenhum `Manifest`
 * na zona é criado neste recorte.
 *
 * Tenant sempre da sessão de console (`organizationId`) e toda query leva
 * `.eq("organization_id", organizationId)` (o client administrativo bypassa
 * RLS; o filtro explícito é obrigatório). `:id` aceita UUID Nexus ou o id de
 * correspondência `manifest_...` da mesma organização; ausente/outra org →
 * 404 uniforme. Nenhum log de corpo, query ou PII.
 */
import type { NextResponse } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { termosDeBusca } from "@/lib/api/busca";
import { fail } from "@/lib/api/wrappers";
import {
  carregarContatosDaEntrega,
  cidadeDaEntrega,
  nomeDaEntrega,
} from "@/lib/expedicao/endereco-da-entrega";
import { camposDeEquipeFaltando, mensagemEquipeFaltando } from "@/lib/expedicao/equipe";
import { carregarGateGoogleDaCarga, mensagemBloqueioGoogle } from "@/lib/expedicao/google-checks";
import { qtdNaoSeparados } from "@/lib/entregas/separacao";
import { garantirDestinosDosPedidos, type PedidoSemEndereco } from "@/lib/rotas/destinos-do-banco";
import {
  enfileirarGeocodificacaoDeDestinos,
  type ClienteDaFila,
} from "@/lib/rotas/geocodificacao-fila";
import {
  cargaCreateSchema,
  cargaPatchSchema,
  COLUNAS_DA_CARGA,
  LIMITE_PEDIDOS_POR_CARGA,
  STATUS_EMBARCAVEIS,
} from "@/lib/schemas/expedicao";
import { createAdminClient } from "@/lib/supabase/admin";

import { CARGAS_CONSOLE_HEADERS, respostaErroInternoCargas } from "./cargas-console";
import {
  CargaIndisponivelP4Error,
  CargaNaoEncontradaP4Error,
  resolverCargaNexusId,
} from "./p4-1-cargas";

type ClienteBanco = ReturnType<typeof createAdminClient>;

/** Estados do item que ainda ocupam o pedido em outra carga (índice parcial). */
const STATUS_ATIVOS_NA_CARGA = ["na_carga", "em_rota"] as const;

/** Campos que a carga concluída ainda aceita editar (manager+). */
const CAMPOS_DA_EQUIPE = new Set(["placa", "veiculo_tipo", "motorista_nome"]);

/** Corpos estritos do BFF de escrita (campo extra/tenant → 422). */
export const cargaCreateEscritaSchema = cargaCreateSchema.strict();
export const cargaPatchEscritaSchema = cargaPatchSchema.strict();
export const cargaAdicionarPedidosEscritaSchema = z
  .object({
    order_ids: z.array(z.string().uuid()).min(1).max(LIMITE_PEDIDOS_POR_CARGA),
  })
  .strict();

export type CargaCreateEscrita = z.infer<typeof cargaCreateEscritaSchema>;
export type CargaPatchEscrita = z.infer<typeof cargaPatchEscritaSchema>;

export class CargaEscritaError extends Error {
  constructor(
    readonly codigo: string,
    readonly status: number,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "CargaEscritaError";
  }
}

function erroNaoEncontradoCarga(): CargaEscritaError {
  return new CargaEscritaError("not_found", 404, "Carga não encontrada.");
}

function erroInterno(mensagem = "Não foi possível concluir a operação da carga."): CargaEscritaError {
  return new CargaEscritaError("internal_error", 500, mensagem);
}

export function responderErroCargaEscrita(
  erro: unknown,
  requestId: string,
  mensagemIndisponivel = "Não foi possível concluir a operação da carga.",
): NextResponse {
  if (erro instanceof CargaEscritaError) {
    return fail(erro.codigo, erro.message, erro.status, {
      requestId,
      headers: { ...CARGAS_CONSOLE_HEADERS },
      ...(erro.details !== undefined ? { details: erro.details } : {}),
    });
  }
  return respostaErroInternoCargas(requestId, mensagemIndisponivel);
}

async function resolverIdCarga(
  admin: ClienteBanco,
  organizationId: string,
  cargaId: string,
): Promise<string> {
  try {
    return await resolverCargaNexusId(admin, organizationId, cargaId);
  } catch (erro) {
    if (erro instanceof CargaNaoEncontradaP4Error) throw erroNaoEncontradoCarga();
    if (erro instanceof CargaIndisponivelP4Error) {
      throw erroInterno("Não foi possível carregar a carga.");
    }
    throw erroInterno("Não foi possível carregar a carga.");
  }
}

interface CargaParaRegras {
  id: string;
  numero: number;
  status: string;
  placa: string | null;
  veiculo_tipo: string | null;
  motorista_nome: string | null;
  created_at: string;
  updated_at: string;
}

interface ItemParaRegras {
  id: string;
  order_id: string;
  sequencia: number;
  status: string;
  separado_em: string | null;
  reconferir_em: string | null;
  reconferir_motivo: string | null;
}

async function carregarCargaParaRegras(
  admin: ClienteBanco,
  organizationId: string,
  cargaId: string,
): Promise<{ carga: CargaParaRegras; itens: ItemParaRegras[] }> {
  const { data: carga, error: erroCarga } = await admin
    .from("shipments")
    .select(COLUNAS_DA_CARGA)
    .eq("id", cargaId)
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (erroCarga) throw erroInterno("Não foi possível carregar a carga.");
  if (!carga) throw erroNaoEncontradoCarga();

  const { data: itens, error: erroItens } = await admin
    .from("shipment_orders")
    .select("id, order_id, sequencia, status, separado_em, reconferir_em, reconferir_motivo")
    .eq("shipment_id", cargaId)
    .eq("organization_id", organizationId)
    .order("sequencia", { ascending: true });
  if (erroItens) throw erroInterno("Não foi possível carregar a carga.");

  return {
    carga: carga as unknown as CargaParaRegras,
    itens: (itens ?? []) as unknown as ItemParaRegras[],
  };
}

// -----------------------------------------------------------------------------
// POST /api/v1/expedicao-bff/cargas — cria carga (mesmas regras do legado)
// -----------------------------------------------------------------------------

export async function criarCargaEscrita(input: {
  organizationId: string;
  usuarioId: string;
  entrada: CargaCreateEscrita;
  requestId: string;
  rota: string;
  admin?: ClienteBanco;
}): Promise<Record<string, unknown>> {
  const admin = input.admin ?? createAdminClient();
  const { organizationId, usuarioId, entrada, requestId, rota } = input;
  const ids = [...new Set(entrada.order_ids)];

  const mudancas: Array<{
    numero: number;
    mercos_ultima_mudanca: {
      em: string;
      campos: Array<{
        campo: string;
        de: string | number | null;
        para: string | number | null;
      }>;
    } | null;
  }> = [];
  const statusComercialPorPedido = new Map<string, string>();

  if (ids.length > 0) {
    const { data: pedidos, error } = await admin
      .from("commercial_orders")
      .select("id, numero, status, mercos_ultima_mudanca")
      .eq("organization_id", organizationId)
      .in("id", ids);
    if (error) throw erroInterno("Erro ao ler os pedidos.");
    const porId = new Map(
      ((pedidos ?? []) as unknown as Array<{ id: string; numero: number; status: string }>).map(
        (p) => [p.id, p],
      ),
    );
    for (const [idDoPedido, pedido] of porId) {
      statusComercialPorPedido.set(idDoPedido, pedido.status);
    }
    for (const pid of ids) {
      const ped = porId.get(pid);
      if (!ped) {
        throw new CargaEscritaError("validation_failed", 422, "Um dos pedidos não existe.");
      }
      if (!(STATUS_EMBARCAVEIS as readonly string[]).includes(ped.status)) {
        throw new CargaEscritaError(
          "validation_failed",
          422,
          `Pedido PED-${String(ped.numero).padStart(4, "0")} está "${ped.status}" — só embarcável aprovado/concluído/faturado.`,
        );
      }
    }

    const { data: ocupados, error: erroOcupados } = await admin
      .from("shipment_orders")
      .select("order_id")
      .eq("organization_id", organizationId)
      .in("order_id", ids)
      .in("status", [...STATUS_ATIVOS_NA_CARGA]);
    if (erroOcupados) throw erroInterno("Erro ao conferir os pedidos da carga.");
    if (Array.isArray(ocupados) && ocupados.length > 0) {
      throw new CargaEscritaError(
        "validation_failed",
        409,
        "Um dos pedidos já está em outra carga.",
      );
    }

    mudancas.push(
      ...((pedidos ?? []) as unknown as Array<{
        numero: number;
        mercos_ultima_mudanca: {
          em: string;
          campos: Array<{
            campo: string;
            de: string | number | null;
            para: string | number | null;
          }>;
        } | null;
      }>)
        .filter((p) => p.mercos_ultima_mudanca != null)
        .map((p) => ({ numero: p.numero, mercos_ultima_mudanca: p.mercos_ultima_mudanca })),
    );
  }

  const avisosDeEndereco: PedidoSemEndereco[] = [];
  let destinos = new Map<string, string>();
  if (ids.length > 0) {
    const {
      destinos: criados,
      erro: erroDestinos,
      incompletos,
    } = await garantirDestinosDosPedidos(admin, organizationId, ids);
    if (erroDestinos) throw erroInterno(erroDestinos);
    avisosDeEndereco.push(...incompletos);
    destinos = criados;
  }

  const { data: numero, error: erroNumero } = await admin.rpc("fn_proximo_numero_carga", {
    p_org: organizationId,
  });
  if (erroNumero || typeof numero !== "number") {
    throw erroInterno("Erro ao numerar a carga.");
  }

  const { data: carga, error: erroCarga } = await admin
    .from("shipments")
    .insert({
      organization_id: organizationId,
      numero,
      placa: entrada.placa || null,
      veiculo_tipo: entrada.veiculo_tipo ?? null,
      motorista_nome: entrada.motorista_nome ?? null,
      status: "montando",
      created_by: usuarioId,
    })
    .select(COLUNAS_DA_CARGA)
    .single();
  if (erroCarga || !carga) throw erroInterno("Erro ao salvar a carga.");
  const cargaId = (carga as unknown as { id: string }).id;

  if (ids.length > 0) {
    const { error: erroItens } = await admin.from("shipment_orders").insert(
      ids.map((order_id, i) => ({
        organization_id: organizationId,
        shipment_id: cargaId,
        order_id,
        sequencia: i + 1,
        status: "na_carga",
        status_comercial_ao_embarcar: statusComercialPorPedido.get(order_id) ?? null,
      })),
    );
    if (erroItens) {
      // Compensação sem migration: não deixa a carga nascer sem os itens.
      try {
        await admin
          .from("shipments")
          .delete()
          .eq("id", cargaId)
          .eq("organization_id", organizationId);
      } catch {
        // A falha original continua sendo o erro devolvido.
      }
      throw erroInterno("Erro ao embarcar os pedidos.");
    }

    for (const [orderId, destinoId] of destinos) {
      await admin
        .from("shipment_orders")
        .update({ destination_id: destinoId })
        .eq("shipment_id", cargaId)
        .eq("order_id", orderId)
        .eq("organization_id", organizationId);
    }

    await enfileirarGeocodificacaoDeDestinos(
      admin as unknown as ClienteDaFila,
      organizationId,
      [...destinos.values()],
      requestId,
    );

    await admin
      .from("commercial_orders")
      .update({ status: "expedido" })
      .eq("organization_id", organizationId)
      .in("id", ids)
      .in("status", [...STATUS_EMBARCAVEIS]);
  }

  await audit({
    organizationId,
    actorUserId: usuarioId,
    action: "shipment.created",
    resourceType: "shipments",
    resourceId: cargaId,
    requestId,
    metadata: { rota, origem: "bff_cargas_f1" },
  });

  const resposta: Record<string, unknown> = {
    ...(carga as unknown as Record<string, unknown>),
    numero,
  };
  if (mudancas.length > 0) resposta.mudancas = mudancas;
  if (avisosDeEndereco.length > 0) resposta.avisos = avisosDeEndereco;
  return resposta;
}

// -----------------------------------------------------------------------------
// PATCH /api/v1/expedicao-bff/cargas/:id — status/equipe (mesmas regras)
// -----------------------------------------------------------------------------

export async function atualizarCargaEscrita(input: {
  organizationId: string;
  usuarioId: string;
  gerente: boolean;
  cargaId: string;
  dados: CargaPatchEscrita;
  requestId: string;
  rota: string;
  admin?: ClienteBanco;
}): Promise<Record<string, unknown>> {
  const admin = input.admin ?? createAdminClient();
  const { organizationId, usuarioId, gerente, requestId, rota } = input;
  const dados = input.dados as Record<string, unknown>;
  if (Object.keys(dados).length === 0) {
    throw new CargaEscritaError("validation_failed", 422, "Nada para atualizar.");
  }

  const cargaId = await resolverIdCarga(admin, organizationId, input.cargaId);
  const antes = await carregarCargaParaRegras(admin, organizationId, cargaId);
  const statusAtual = antes.carga.status;

  if (statusAtual === "concluida") {
    if (!gerente) {
      throw new CargaEscritaError(
        "forbidden_role",
        403,
        "Editar carga concluída exige gerente.",
      );
    }
    const foraDaEquipe = Object.keys(dados).filter((campo) => !CAMPOS_DA_EQUIPE.has(campo));
    if (foraDaEquipe.length > 0) {
      throw new CargaEscritaError(
        "validation_failed",
        422,
        "Carga concluída só aceita motorista, veículo e placa.",
        { campos: foraDaEquipe },
      );
    }
  }

  const statusNovo = dados.status as string | undefined;
  if (statusNovo) {
    if (statusAtual === "concluida" || statusAtual === "cancelada") {
      throw new CargaEscritaError(
        "validation_failed",
        422,
        "Carga encerrada não muda de status.",
      );
    }
    if (statusAtual === "em_rota" && statusNovo === "montando") {
      throw new CargaEscritaError(
        "validation_failed",
        422,
        "Rota em andamento não volta para 'montando'.",
      );
    }
    if (statusAtual === "em_rota" && statusNovo === "cancelada" && !gerente) {
      throw new CargaEscritaError(
        "forbidden_role",
        403,
        "Cancelar uma rota em andamento exige gerente.",
      );
    }
    if (statusNovo === "em_rota" && statusAtual === "montando") {
      const faltandoEquipe = camposDeEquipeFaltando({
        motorista_nome: antes.carga.motorista_nome,
      });
      if (faltandoEquipe.length > 0) {
        throw new CargaEscritaError("validation_failed", 422, mensagemEquipeFaltando(), {
          campos: faltandoEquipe,
        });
      }
      const naoSeparados = qtdNaoSeparados(antes.itens);
      if (naoSeparados > 0) {
        throw new CargaEscritaError(
          "validation_failed",
          422,
          `${naoSeparados} pedido(s) ainda sem separação/conferência.`,
        );
      }
      const { gate: gateGoogle } = await carregarGateGoogleDaCarga(
        admin as never,
        organizationId,
        cargaId,
      );
      if (gateGoogle.erro_consulta) throw erroInterno(gateGoogle.erro_consulta);
      if (!gateGoogle.liberado) {
        throw new CargaEscritaError(
          "validation_failed",
          422,
          mensagemBloqueioGoogle(gateGoogle),
          { google_checks: gateGoogle },
        );
      }
    }
    if (statusNovo === "concluida") {
      const pendentes = antes.itens.filter((i) =>
        ["na_carga", "em_rota", "em_atendimento"].includes(i.status),
      );
      if (pendentes.length > 0) {
        throw new CargaEscritaError(
          "validation_failed",
          422,
          `${pendentes.length} pedido(s) ainda sem desfecho (entregue ou devolvido).`,
        );
      }
    }
  }

  const { data, error } = await admin
    .from("shipments")
    .update(dados)
    .eq("id", cargaId)
    .eq("organization_id", organizationId)
    .select(COLUNAS_DA_CARGA)
    .single();
  if (error || !data) throw erroNaoEncontradoCarga();

  if (statusNovo === "em_rota" && statusAtual === "montando") {
    await admin
      .from("shipment_orders")
      .update({ status: "em_rota" })
      .eq("shipment_id", cargaId)
      .eq("organization_id", organizationId)
      .eq("status", "na_carga");
  }

  await audit({
    organizationId,
    actorUserId: usuarioId,
    action: "shipment.updated",
    resourceType: "shipments",
    resourceId: cargaId,
    requestId,
    metadata: {
      status_antes: statusAtual,
      status_depois: statusNovo ?? statusAtual,
      campos: Object.keys(dados),
      alteracoes: Object.fromEntries(
        Object.entries(dados)
          .filter(([campo]) => CAMPOS_DA_EQUIPE.has(campo))
          .map(([campo, para]) => [
            campo,
            {
              de: (antes.carga as unknown as Record<string, unknown>)[campo] ?? null,
              para,
            },
          ]),
      ),
      rota,
      origem: "bff_cargas_f1",
    },
  });

  return data as unknown as Record<string, unknown>;
}

// -----------------------------------------------------------------------------
// GET/POST /api/v1/expedicao-bff/cargas/:id/orders — elegíveis e adicionar
// -----------------------------------------------------------------------------

const COLUNAS_PEDIDO =
  "id, numero, numero_mercos, cliente_nome, cliente_documento, contact_id, endereco_entrega, total_cents, status";

export interface FiltrosPedidosElegiveis {
  pagina: number;
  limite: number;
  busca?: string;
  status?: (typeof STATUS_EMBARCAVEIS)[number];
}

export async function listarPedidosElegiveisCargaEscrita(input: {
  organizationId: string;
  cargaId: string;
  filtros: FiltrosPedidosElegiveis;
  admin?: ClienteBanco;
}): Promise<Record<string, unknown>> {
  const admin = input.admin ?? createAdminClient();
  const { organizationId, filtros } = input;
  const { pagina, limite, busca, status } = filtros;
  const de = (pagina - 1) * limite;

  const cargaId = await resolverIdCarga(admin, organizationId, input.cargaId);
  const { data: carga, error: erroCarga } = await admin
    .from("shipments")
    .select("id, status")
    .eq("id", cargaId)
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (erroCarga) throw erroInterno("Não foi possível carregar a carga.");
  if (!carga) throw erroNaoEncontradoCarga();
  const cargaStatus = (carga as unknown as { status: string }).status;
  if (cargaStatus !== "montando") {
    return {
      carga_status: cargaStatus,
      pedidos: [],
      em_outra_rota: [],
      total: 0,
      pagina,
      limite,
    };
  }

  const { data: ocupadosRaw, error: erroOcupados } = await admin
    .from("shipment_orders")
    .select("order_id")
    .eq("organization_id", organizationId)
    .in("status", [...STATUS_ATIVOS_NA_CARGA]);
  if (erroOcupados) throw erroInterno("Erro ao listar os pedidos da carga.");
  const ocupados = [
    ...new Set(((ocupadosRaw ?? []) as unknown as { order_id: string }[]).map((o) => o.order_id)),
  ];

  const termos = busca ? termosDeBusca(busca) : [];
  let q = admin
    .from("commercial_orders")
    .select(COLUNAS_PEDIDO, { count: "exact" })
    .eq("organization_id", organizationId)
    .in("status", [...STATUS_EMBARCAVEIS]);
  if (status) q = q.eq("status", status);
  for (const termo of termos) {
    const filtrosOr = [`cliente_nome.ilike.%${termo}%`, `endereco_entrega.ilike.%${termo}%`];
    const numero = /^\d{1,9}$/.test(termo) ? Number(termo) : null;
    if (numero) filtrosOr.push(`numero.eq.${numero}`, `numero_mercos.eq.${numero}`);
    q = q.or(filtrosOr.join(","));
  }
  if (ocupados.length > 0) q = q.not("id", "in", `(${ocupados.join(",")})`);

  const { data: pedidosData, count, error: erroPedidos } = await q
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(de, de + limite - 1);
  if (erroPedidos) throw erroInterno("Erro ao listar os pedidos da carga.");
  const todosOsPedidos = (pedidosData ?? []) as unknown as Record<string, unknown>[];

  let emOutraRota: Record<string, unknown>[] = [];
  if (ocupados.length > 0) {
    const { data: outraRota } = await admin
      .from("commercial_orders")
      .select("id, numero, cliente_nome")
      .eq("organization_id", organizationId)
      .in("status", [...STATUS_EMBARCAVEIS])
      .in("id", ocupados);
    emOutraRota = (outraRota ?? []) as unknown as Record<string, unknown>[];
  }

  const contatos = await carregarContatosDaEntrega(admin as never, organizationId, todosOsPedidos);

  return {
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
  };
}

export async function adicionarPedidosCargaEscrita(input: {
  organizationId: string;
  usuarioId: string;
  cargaId: string;
  orderIds: string[];
  requestId: string;
  rota: string;
  admin?: ClienteBanco;
}): Promise<Record<string, unknown>> {
  const admin = input.admin ?? createAdminClient();
  const { organizationId, usuarioId, requestId, rota } = input;
  const ids = [...new Set(input.orderIds)];
  const cargaId = await resolverIdCarga(admin, organizationId, input.cargaId);

  const { data: carga, error: erroCarga } = await admin
    .from("shipments")
    .select("id, numero, status")
    .eq("id", cargaId)
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (erroCarga) throw erroInterno("Não foi possível carregar a carga.");
  if (!carga) throw erroNaoEncontradoCarga();
  const statusDaCarga = (carga as unknown as { status: string }).status;
  if (statusDaCarga !== "montando") {
    throw new CargaEscritaError(
      "validation_failed",
      422,
      "Só carga em montagem aceita pedido novo — a que já saiu tem a rota lida pelo motorista.",
    );
  }

  const { count: itensAtuais, error: erroContagem } = await admin
    .from("shipment_orders")
    .select("id", { count: "exact", head: true })
    .eq("shipment_id", cargaId)
    .eq("organization_id", organizationId);
  if (erroContagem) throw erroInterno("Erro ao conferir o total de pedidos da carga.");
  const totalAtual = itensAtuais ?? 0;
  const totalDepois = totalAtual + ids.length;
  if (totalDepois > LIMITE_PEDIDOS_POR_CARGA) {
    throw new CargaEscritaError(
      "validation_failed",
      422,
      `A carga aceita no máximo ${LIMITE_PEDIDOS_POR_CARGA} pedidos — ela já tem ${totalAtual} e esta inclusão levaria a ${totalDepois}.`,
      {
        limite: LIMITE_PEDIDOS_POR_CARGA,
        total_atual: totalAtual,
        solicitados: ids.length,
      },
    );
  }

  const { data: pedidos, error: erroPedidos } = await admin
    .from("commercial_orders")
    .select("id, numero, status")
    .eq("organization_id", organizationId)
    .in("id", ids);
  if (erroPedidos) throw erroInterno("Erro ao ler os pedidos.");
  const porId = new Map(
    ((pedidos ?? []) as unknown as { id: string; numero: number; status: string }[]).map((p) => [
      p.id,
      p,
    ]),
  );
  for (const orderId of ids) {
    const ped = porId.get(orderId);
    if (!ped) {
      throw new CargaEscritaError("validation_failed", 422, "Um dos pedidos não existe.");
    }
    if (!(STATUS_EMBARCAVEIS as readonly string[]).includes(ped.status)) {
      throw new CargaEscritaError(
        "validation_failed",
        422,
        `Pedido PED-${String(ped.numero).padStart(4, "0")} está "${ped.status}" — só embarcável aprovado/concluído/faturado.`,
      );
    }
  }

  const { data: jaEmCarga, error: erroJaEmCarga } = await admin
    .from("shipment_orders")
    .select("order_id")
    .eq("organization_id", organizationId)
    .in("order_id", ids)
    .in("status", [...STATUS_ATIVOS_NA_CARGA]);
  if (erroJaEmCarga) throw erroInterno("Erro ao conferir os pedidos da carga.");
  if (Array.isArray(jaEmCarga) && jaEmCarga.length > 0) {
    throw new CargaEscritaError(
      "validation_failed",
      409,
      "Um dos pedidos já está em outra carga.",
    );
  }

  const { data: ultimo, error: erroUltimo } = await admin
    .from("shipment_orders")
    .select("sequencia")
    .eq("shipment_id", cargaId)
    .eq("organization_id", organizationId)
    .order("sequencia", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (erroUltimo) throw erroInterno("Erro ao numerar os pedidos da carga.");
  const base = (ultimo as unknown as { sequencia: number } | null)?.sequencia ?? 0;

  const {
    destinos,
    erro: erroDestinos,
    incompletos,
  } = await garantirDestinosDosPedidos(admin, organizationId, ids);
  if (erroDestinos) throw erroInterno(erroDestinos);

  const { data: inseridos, error: erroItens } = await admin
    .from("shipment_orders")
    .insert(
      ids.map((orderId, i) => ({
        organization_id: organizationId,
        shipment_id: cargaId,
        order_id: orderId,
        sequencia: base + i + 1,
        status: "na_carga",
        status_comercial_ao_embarcar: porId.get(orderId)?.status ?? null,
      })),
    )
    .select("id, order_id, sequencia");
  if (erroItens) throw erroInterno("Erro ao pôr os pedidos na carga.");

  for (const [orderId, destinoId] of destinos) {
    await admin
      .from("shipment_orders")
      .update({ destination_id: destinoId })
      .eq("shipment_id", cargaId)
      .eq("order_id", orderId)
      .eq("organization_id", organizationId);
  }

  await enfileirarGeocodificacaoDeDestinos(
    admin as unknown as ClienteDaFila,
    organizationId,
    [...destinos.values()],
    requestId,
  );

  await admin
    .from("commercial_orders")
    .update({ status: "expedido" })
    .eq("organization_id", organizationId)
    .in("id", ids)
    .in("status", [...STATUS_EMBARCAVEIS]);

  await audit({
    organizationId,
    actorUserId: usuarioId,
    action: "shipment_order.added",
    resourceType: "shipments",
    resourceId: cargaId,
    requestId,
    metadata: { rota, origem: "bff_cargas_f1", pedidos: ids.length },
  });

  return {
    adicionados: inseridos ?? [],
    shipment_id: cargaId,
    ...(incompletos.length > 0 ? { avisos: incompletos } : {}),
  };
}

// -----------------------------------------------------------------------------
// DELETE /api/v1/expedicao-bff/cargas/:id/orders/:orderId — remove pedido
// -----------------------------------------------------------------------------

export async function removerPedidoCargaEscrita(input: {
  organizationId: string;
  usuarioId: string;
  cargaId: string;
  orderId: string;
  requestId: string;
  rota: string;
  admin?: ClienteBanco;
}): Promise<{ order_id: string }> {
  const admin = input.admin ?? createAdminClient();
  const { organizationId, usuarioId, requestId, rota, orderId } = input;
  const cargaId = await resolverIdCarga(admin, organizationId, input.cargaId);

  const { data: item, error: erroItem } = await admin
    .from("shipment_orders")
    .select("id, status, status_comercial_ao_embarcar")
    .eq("shipment_id", cargaId)
    .eq("order_id", orderId)
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (erroItem) throw erroInterno("Erro ao carregar o pedido da carga.");
  if (!item) {
    throw new CargaEscritaError("not_found", 404, "Pedido não está nesta carga.");
  }
  const itemRow = item as unknown as {
    id: string;
    status: string;
    status_comercial_ao_embarcar: string | null;
  };
  if (itemRow.status === "em_rota") {
    throw new CargaEscritaError(
      "validation_failed",
      422,
      "Pedido já está em rota — não pode ser removido da carga.",
    );
  }
  if (itemRow.status !== "na_carga") {
    throw new CargaEscritaError(
      "validation_failed",
      422,
      "Só pedido ainda na carga pode sair dela.",
    );
  }

  const { data: carga, error: erroCarga } = await admin
    .from("shipments")
    .select("status")
    .eq("id", cargaId)
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (erroCarga) throw erroInterno("Erro ao conferir a carga.");
  if (!carga) throw erroNaoEncontradoCarga();
  if ((carga as unknown as { status: string }).status !== "montando") {
    throw new CargaEscritaError(
      "validation_failed",
      422,
      "Só carga em montagem aceita remover pedido — a que já saiu tem a rota lida pelo motorista.",
    );
  }

  const { data: removido, error: erroRemocao } = await admin.rpc("fn_remover_pedido_da_carga", {
    p_org: organizationId,
    p_shipment: cargaId,
    p_order: orderId,
  });
  if (erroRemocao) throw erroInterno("Erro ao tirar o pedido da carga.");
  const resultadoRemocao = removido as unknown as { status: string } | null;
  if (resultadoRemocao?.status === "nao_encontrado") {
    throw new CargaEscritaError("not_found", 404, "Pedido não está nesta carga.");
  }
  if (resultadoRemocao?.status === "estado_invalido") {
    throw new CargaEscritaError(
      "validation_failed",
      422,
      "Só pedido ainda na carga pode sair dela.",
    );
  }

  const statusDeVolta = itemRow.status_comercial_ao_embarcar ?? "aprovado";
  await admin
    .from("commercial_orders")
    .update({ status: statusDeVolta })
    .eq("organization_id", organizationId)
    .eq("id", orderId)
    .eq("status", "expedido");

  await audit({
    organizationId,
    actorUserId: usuarioId,
    action: "shipment_order.removed",
    resourceType: "shipment_orders",
    resourceId: itemRow.id,
    requestId,
    metadata: { rota, origem: "bff_cargas_f1", carga_id: cargaId },
  });

  return { order_id: orderId };
}

// -----------------------------------------------------------------------------
// HTTP — validação de Idempotency-Key e resposta com replay forte
// -----------------------------------------------------------------------------

export const CARGA_ESCRITA_IDEM_RE = /^[A-Za-z0-9._:-]{8,200}$/;

export function validarIdempotencyKeyCargaEscrita(
  req: { headers: { get(nome: string): string | null } },
  requestId: string,
): ReturnType<typeof fail> | null {
  const chave = req.headers.get("idempotency-key")?.trim() ?? "";
  if (!CARGA_ESCRITA_IDEM_RE.test(chave)) {
    return fail("validation_failed", "Idempotency-Key obrigatório.", 422, {
      requestId,
      headers: { ...CARGAS_CONSOLE_HEADERS },
    });
  }
  return null;
}
