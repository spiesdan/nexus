/**
 * P4.1 F1 — leitura e ações de separação/conferência da carga no BFF do
 * console (AD-P4.1-02/03).
 *
 * Fonte é o próprio schema Nexus (`shipments`, `shipment_orders`,
 * `commercial_orders`), sem migration nova: o que já existe em 0240/0297 é
 * a verdade. Toda query é filtrada por `organization_id` resolvido da sessão
 * no handler; a carga de outra organização e o pedido que não está nela
 * respondem igual (404 uniforme no handler).
 */
import { audit } from "@/lib/audit";
import { numeroDoPedido } from "@/lib/format/moeda";
import { createAdminClient } from "@/lib/supabase/admin";
import { coletarEmLotes } from "@/lib/supabase/consultas-em-lote";

import type {
  PainelSeparacao,
  PendenciaGateP4_1,
  SelecaoPedidos,
} from "./contrato-p4-1";
import {
  montarPainelSeparacao,
  montarSelecaoPorContagem,
  type ItemSeparacaoInspecao,
} from "./p4-1-separacao";

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ClienteBanco = ReturnType<typeof createAdminClient>;

export class CargaIndisponivelP4Error extends Error {
  constructor() {
    super("Separação da carga indisponível.");
    this.name = "CargaIndisponivelP4Error";
  }
}

export class CargaNaoEncontradaP4Error extends Error {
  constructor() {
    super("Recurso não encontrado.");
    this.name = "CargaNaoEncontradaP4Error";
  }
}

export class CargaEstadoConflitoP4Error extends Error {
  readonly status: string;
  readonly pendencias?: PendenciaGateP4_1[];

  constructor(status: string, pendencias?: PendenciaGateP4_1[]) {
    super("A carga não está mais em montagem.");
    this.name = "CargaEstadoConflitoP4Error";
    this.status = status;
    this.pendencias = pendencias;
  }
}

export interface CargaResumoP4 {
  id: string;
  numero: number;
  status: string;
}

interface CargaRow {
  id: string;
  numero: number | null;
  status: string;
}

interface ItemRow {
  id: string;
  order_id: string;
  sequencia: number;
  status: string;
  separado_em: string | null;
  reconferir_em: string | null;
  reconferir_motivo: string | null;
}

interface ItemBase extends ItemSeparacaoInspecao {
  id: string;
  sequencia: number;
  status: string;
}

function numeroFormatado(valor: unknown): string {
  if (typeof valor === "number" && Number.isInteger(valor)) return numeroDoPedido(valor);
  if (typeof valor === "string" && valor.trim().length > 0) return valor.trim();
  throw new CargaIndisponivelP4Error();
}

/**
 * Resolve o id da carga recebido da zona (`manifest_...`) para o UUID Nexus
 * via `expedicao_correspondencia` (`entidade='carga'`), escopado à org.
 * UUID Nexus segue direto; id de outra org/inexistente → 404 uniforme.
 */
export async function resolverCargaNexusId(
  admin: ClienteBanco,
  organizationId: string,
  cargaId: string,
): Promise<string> {
  if (UUID_RE.test(cargaId)) return cargaId;
  const id = cargaId.trim();
  if (id.length === 0 || id.length > 200) throw new CargaNaoEncontradaP4Error();
  const { data, error } = await admin
    .from("expedicao_correspondencia")
    .select("nexus_id")
    .eq("organization_id", organizationId)
    .eq("entidade", "carga")
    .eq("fleetbase_id", id)
    .maybeSingle();
  if (error) throw new CargaIndisponivelP4Error();
  const nexusId =
    data && typeof (data as Record<string, unknown>).nexus_id === "string"
      ? ((data as Record<string, unknown>).nexus_id as string)
      : null;
  if (!nexusId || !UUID_RE.test(nexusId)) throw new CargaNaoEncontradaP4Error();
  return nexusId;
}

async function lerCarga(
  admin: ClienteBanco,
  organizationId: string,
  cargaId: string,
): Promise<CargaResumoP4> {
  const nexusId = await resolverCargaNexusId(admin, organizationId, cargaId);
  const { data, error } = await admin
    .from("shipments")
    .select("id, numero, status")
    .eq("id", nexusId)
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (error) throw new CargaIndisponivelP4Error();
  if (!data) throw new CargaNaoEncontradaP4Error();
  const row = data as unknown as CargaRow;
  return {
    id: row.id,
    numero: typeof row.numero === "number" ? row.numero : 0,
    status: row.status,
  };
}

async function lerItens(
  admin: ClienteBanco,
  organizationId: string,
  cargaId: string,
): Promise<ItemBase[]> {
  const { data, error } = await admin
    .from("shipment_orders")
    .select("id, order_id, sequencia, status, separado_em, reconferir_em, reconferir_motivo")
    .eq("shipment_id", cargaId)
    .eq("organization_id", organizationId)
    .order("sequencia", { ascending: true });
  if (error) throw new CargaIndisponivelP4Error();
  const rows = (data ?? []) as unknown as ItemRow[];
  if (rows.length === 0) return [];

  const ids = [...new Set(rows.map((r) => r.order_id))];
  const pedidos = await coletarEmLotes<Record<string, unknown>>(ids, (lote) =>
    admin
      .from("commercial_orders")
      .select("id, numero, total_cents")
      .eq("organization_id", organizationId)
      .in("id", lote),
  );
  if (pedidos.error) throw new CargaIndisponivelP4Error();
  const porId = new Map(
    pedidos.data.map((p) => [String(p.id), p]),
  );

  return rows.map((row) => {
    const pedido = porId.get(row.order_id);
    if (!pedido) throw new CargaIndisponivelP4Error();
    return {
      id: row.id,
      order_id: row.order_id,
      sequencia: row.sequencia,
      status: row.status,
      separado_em: row.separado_em ?? null,
      reconferir_em: row.reconferir_em ?? null,
      reconferir_motivo: row.reconferir_motivo ?? null,
      numero: numeroFormatado(pedido.numero),
      total_cents:
        typeof pedido.total_cents === "number" && Number.isInteger(pedido.total_cents)
          ? pedido.total_cents
          : null,
    };
  });
}

function painelDe(itens: readonly ItemBase[]): PainelSeparacao {
  return montarPainelSeparacao(
    itens.map((item) => ({
      order_id: item.order_id,
      numero: item.numero,
      separado_em: item.separado_em,
      reconferir_em: item.reconferir_em,
      reconferir_motivo: item.reconferir_motivo,
      total_cents: item.total_cents,
    })),
  );
}

export async function carregarPainelSeparacao(input: {
  organizationId: string;
  cargaId: string;
  admin?: ClienteBanco;
}): Promise<{ carga: CargaResumoP4; painel: PainelSeparacao }> {
  const admin = input.admin ?? createAdminClient();
  const carga = await lerCarga(admin, input.organizationId, input.cargaId);
  const itens = await lerItens(admin, input.organizationId, carga.id);
  return { carga, painel: painelDe(itens) };
}

export async function carregarSelecaoDaCarga(input: {
  organizationId: string;
  cargaId: string;
  admin?: ClienteBanco;
}): Promise<{ carga: CargaResumoP4; selecao: SelecaoPedidos }> {
  const { carga, painel } = await carregarPainelSeparacao(input);
  return { carga, selecao: montarSelecaoPorContagem(painel.total) };
}

export type AcaoSeparacaoP4 = "separar" | "separar_todos" | "reconferir";

export async function executarAcaoSeparacao(input: {
  organizationId: string;
  usuarioId: string;
  cargaId: string;
  acao: AcaoSeparacaoP4;
  orderId?: string;
  requestId: string;
  rota: string;
  admin?: ClienteBanco;
}): Promise<{ carga: CargaResumoP4; painel: PainelSeparacao; afetados: number }> {
  const { organizationId, usuarioId, cargaId, acao, requestId, rota } = input;
  const admin = input.admin ?? createAdminClient();
  const carga = await lerCarga(admin, organizationId, cargaId);
  const cargaNexusId = carga.id;
  const itens = await lerItens(admin, organizationId, cargaNexusId);
  let afetados = 0;

  if (acao === "separar" || acao === "reconferir") {
    const orderId = input.orderId ?? "";
    if (!UUID_RE.test(orderId)) throw new CargaNaoEncontradaP4Error();
    const item = itens.find((i) => i.order_id === orderId);
    if (!item) throw new CargaNaoEncontradaP4Error();

    if (acao === "separar") {
      if (carga.status !== "montando") throw new CargaEstadoConflitoP4Error(carga.status);
      if (item.separado_em == null) {
        const { data: marcados, error } = await admin
          .from("shipment_orders")
          .update({ separado_em: new Date().toISOString(), separado_por: usuarioId })
          .eq("id", item.id)
          .eq("shipment_id", cargaNexusId)
          .eq("organization_id", organizationId)
          .is("separado_em", null)
          .select("id");
        if (error) throw new CargaIndisponivelP4Error();
        afetados = Array.isArray(marcados) ? marcados.length : 0;
        if (afetados > 0) {
          await audit({
            action: "shipment_order.separado",
            actorUserId: usuarioId,
            organizationId,
            resourceType: "shipment_orders",
            resourceId: item.id,
            requestId,
            metadata: { rota, recurso: `order:${orderId}` },
          });
        }
      }
    } else if (item.reconferir_em != null || item.reconferir_motivo != null) {
      const { data: limpos, error } = await admin
        .from("shipment_orders")
        .update({ reconferir_em: null, reconferir_motivo: null })
        .eq("id", item.id)
        .eq("shipment_id", cargaNexusId)
        .eq("organization_id", organizationId)
        .select("id");
      if (error) throw new CargaIndisponivelP4Error();
      afetados = Array.isArray(limpos) ? limpos.length : 0;
      if (afetados > 0) {
        await audit({
          action: "shipment_order.reconferido",
          actorUserId: usuarioId,
          organizationId,
          resourceType: "shipment_orders",
          resourceId: item.id,
          requestId,
          metadata: { rota, recurso: `order:${orderId}` },
        });
      }
    }
  } else {
    if (carga.status !== "montando") throw new CargaEstadoConflitoP4Error(carga.status);
    const pendentes = itens.filter((i) => i.separado_em == null);
    if (pendentes.length > 0) {
      const { data: marcados, error } = await admin
        .from("shipment_orders")
        .update({ separado_em: new Date().toISOString(), separado_por: usuarioId })
        .eq("shipment_id", cargaNexusId)
        .eq("organization_id", organizationId)
        .is("separado_em", null)
        .select("id");
      if (error) throw new CargaIndisponivelP4Error();
      afetados = Array.isArray(marcados) ? marcados.length : 0;
    }
    await audit({
      action: "shipment.separacao_lote",
      actorUserId: usuarioId,
      organizationId,
      resourceType: "shipments",
      resourceId: cargaNexusId,
      requestId,
      metadata: {
        rota,
        marcados: afetados,
        total: itens.length,
        ja_separados: itens.length - pendentes.length,
      },
    });
  }

  const itensFrescos = await lerItens(admin, organizationId, cargaNexusId);
  return { carga, painel: painelDe(itensFrescos), afetados };
}
