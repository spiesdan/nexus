/**
 * P4.1 F2 — AD-P4.1-06: pedido comercial/fiscal (somente leitura) e
 * documento fiscal por rota autenticada same-origin do BFF.
 *
 * A autoridade é o pedido comercial do Nexus (`commercial_orders` + itens +
 * `invoices`); nada aqui altera preço/item/fiscal. Pedido de outra org e
 * pedido inexistente respondem igual (404 uniforme no handler).
 */
import { baseDoStorage, urlPublicaDoLogo } from "@/lib/branding/logo";
import { marcaDaOrganizacaoDeSettings } from "@/lib/branding/organizacao";
import { numeroDoPedido } from "@/lib/format/moeda";
import { createAdminClient } from "@/lib/supabase/admin";

import { pedidoComercialFiscalSchema, type PedidoComercialFiscal } from "./contrato-p4-1";
import { CargaIndisponivelP4Error, UUID_RE } from "./p4-1-cargas";
import { PedidoNaoEncontradoP4Error, ValidacaoP4Error } from "./p4-1-erros";

type ClienteBanco = ReturnType<typeof createAdminClient>;

interface NotaFiscalRow {
  serie: string;
  numero: number | null;
  xml: string | null;
  status: string;
}

const SITUACAO_FISCAL_HUMANA: Readonly<Record<string, string>> = {
  pendente: "Nota pendente",
  autorizada: "Nota autorizada",
  denegada: "Nota denegada",
  cancelada: "Nota cancelada",
  erro: "Erro na nota",
};

export function situacaoFiscalHumana(status: string | null | undefined): string | null {
  if (!status) return null;
  return SITUACAO_FISCAL_HUMANA[status] ?? null;
}

/**
 * Aceita tanto o UUID do pedido comercial Nexus quanto o `order_...` da zona:
 * a correspondência `pedido_comercial` (`fleetbase_id` → `nexus_id`) resolve o
 * id da zona para o pedido Nexus, escopado à organização da sessão.
 */
async function resolverPedidoNexusP4(
  admin: ClienteBanco,
  organizationId: string,
  orderId: string,
): Promise<string | null> {
  if (UUID_RE.test(orderId)) return orderId;
  const id = orderId.trim();
  if (id.length === 0 || id.length > 200) return null;
  const { data, error } = await admin
    .from("expedicao_correspondencia")
    .select("nexus_id")
    .eq("organization_id", organizationId)
    .eq("entidade", "pedido_comercial")
    .eq("fleetbase_id", id)
    .maybeSingle();
  if (error) throw new CargaIndisponivelP4Error();
  const nexusId =
    data && typeof (data as Record<string, unknown>).nexus_id === "string"
      ? ((data as Record<string, unknown>).nexus_id as string)
      : null;
  return nexusId && UUID_RE.test(nexusId) ? nexusId : null;
}

async function buscarNotaDoPedidoP4(
  admin: ClienteBanco,
  organizationId: string,
  orderId: string,
): Promise<NotaFiscalRow | null> {
  const { data: direta, error: erroDireta } = await admin
    .from("invoices")
    .select("serie, numero, xml, status")
    .eq("organization_id", organizationId)
    .eq("order_id", orderId)
    .order("created_at", { ascending: false })
    .limit(1);
  if (erroDireta) throw new CargaIndisponivelP4Error();
  const primeira = (direta ?? [])[0] as NotaFiscalRow | undefined;
  if (primeira) return primeira;

  const { data: vinculo, error: erroVinculo } = await admin
    .from("invoice_orders")
    .select("invoice_id")
    .eq("organization_id", organizationId)
    .eq("order_id", orderId)
    .limit(1);
  if (erroVinculo) throw new CargaIndisponivelP4Error();
  const invoiceId = (vinculo ?? [])[0]?.invoice_id;
  if (typeof invoiceId !== "string" || invoiceId.length === 0) return null;

  const { data: daNota, error: erroNota } = await admin
    .from("invoices")
    .select("serie, numero, xml, status")
    .eq("organization_id", organizationId)
    .eq("id", invoiceId)
    .maybeSingle();
  if (erroNota) throw new CargaIndisponivelP4Error();
  if (!daNota) return null;
  return daNota as unknown as NotaFiscalRow;
}

export async function carregarPedidoComercialFiscalP4(input: {
  organizationId: string;
  orderId: string;
  admin?: ClienteBanco;
}): Promise<PedidoComercialFiscal> {
  const admin = input.admin ?? createAdminClient();
  const orderIdNexus = await resolverPedidoNexusP4(admin, input.organizationId, input.orderId);
  if (!orderIdNexus) throw new PedidoNaoEncontradoP4Error();

  const { data: pedidoData, error: erroPedido } = await admin
    .from("commercial_orders")
    .select("id, numero, total_cents, condicao_pagamento, moeda")
    .eq("id", orderIdNexus)
    .eq("organization_id", input.organizationId)
    .maybeSingle();
  if (erroPedido) throw new CargaIndisponivelP4Error();
  if (!pedidoData) throw new PedidoNaoEncontradoP4Error();
  const pedido = pedidoData as unknown as {
    id: string;
    numero: number;
    total_cents: number | null;
    condicao_pagamento: string | null;
    moeda: string | null;
  };
  const moeda = pedido.moeda ?? "BRL";
  if (moeda !== "BRL") throw new CargaIndisponivelP4Error();

  const { data: itensData, error: erroItens } = await admin
    .from("commercial_order_items")
    .select("produto_nome, produto_codigo, quantidade, subtotal_cents, posicao")
    .eq("organization_id", input.organizationId)
    .eq("order_id", orderIdNexus)
    .order("posicao", { ascending: true });
  if (erroItens) throw new CargaIndisponivelP4Error();
  const itens = ((itensData ?? []) as unknown as Array<Record<string, unknown>>).map((item) => {
    const nome = typeof item.produto_nome === "string" ? item.produto_nome.trim() : "";
    const codigo = typeof item.produto_codigo === "string" ? item.produto_codigo.trim() : "";
    return {
      descricao: nome.length > 0 ? nome : codigo.length > 0 ? codigo : "Item",
      quantidade: typeof item.quantidade === "number" ? item.quantidade : Number(item.quantidade ?? 0),
      total_cents:
        typeof item.subtotal_cents === "number"
          ? item.subtotal_cents
          : Number(item.subtotal_cents ?? 0),
    };
  });

  const { data: itensCarga, error: erroItensCarga } = await admin
    .from("shipment_orders")
    .select("reconferir_em, reconferir_motivo")
    .eq("organization_id", input.organizationId)
    .eq("order_id", orderIdNexus)
    .order("reconferir_em", { ascending: false });
  if (erroItensCarga) throw new CargaIndisponivelP4Error();
  const reconferencia = ((itensCarga ?? []) as unknown as Array<Record<string, unknown>>).find(
    (r) => typeof r.reconferir_em === "string" && r.reconferir_em.length > 0,
  );
  const motivoReconferir =
    reconferencia && typeof reconferencia.reconferir_motivo === "string"
      ? reconferencia.reconferir_motivo.trim()
      : "";
  const reconferir = reconferencia
    ? { motivo: motivoReconferir.length > 0 ? motivoReconferir : "Reconferência solicitada." }
    : null;

  const nota = await buscarNotaDoPedidoP4(admin, input.organizationId, orderIdNexus);
  const documentoFiscalUrl =
    nota && typeof nota.xml === "string" && nota.xml.trim().length > 0
      ? `/api/v1/expedicao-bff/orders/${orderIdNexus}/documento-fiscal`
      : null;

  return pedidoComercialFiscalSchema.parse({
    numero: numeroDoPedido(pedido.numero),
    itens,
    total_cents:
      typeof pedido.total_cents === "number"
        ? pedido.total_cents
        : Number(pedido.total_cents ?? 0),
    moeda: "BRL",
    condicao_pagamento: pedido.condicao_pagamento ?? null,
    situacao_fiscal: situacaoFiscalHumana(nota?.status),
    documento_fiscal_url: documentoFiscalUrl,
    pedido_url: `/app/pedidos/${orderIdNexus}`,
    reconferir,
  });
}

export interface NotaParaDocumentoFiscalP4 {
  serie: string;
  numero: number | null;
  xml: string;
}

/**
 * Logo da própria organização (white-label) para o DANFE. Falha de leitura ou
 * imagem ausente não impede o documento: devolve `null`. A chave do sidecar
 * nunca entra aqui nem na resposta.
 */
export async function buscarLogoDocumentoFiscalP4(input: {
  organizationId: string;
  admin?: ClienteBanco;
  sinal?: AbortSignal;
}): Promise<string | null> {
  try {
    const admin = input.admin ?? createAdminClient();
    const { data: org } = await admin
      .from("organizations")
      .select("settings")
      .eq("id", input.organizationId)
      .maybeSingle();
    const caminho = marcaDaOrganizacaoDeSettings(
      (org as unknown as { settings: unknown } | null)?.settings,
    )?.logo_path;
    if (!caminho) return null;
    const baseStorage = baseDoStorage();
    if (!baseStorage) return null;
    const imagem = await fetch(urlPublicaDoLogo(caminho, baseStorage), {
      ...(input.sinal ? { signal: input.sinal } : {}),
    }).catch(() => null);
    if (!imagem?.ok) return null;
    const bytes = Buffer.from(await imagem.arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > 512 * 1024) return null;
    return bytes.toString("base64");
  } catch {
    return null;
  }
}

export async function buscarNotaParaDocumentoFiscalP4(input: {
  organizationId: string;
  orderId: string;
  admin?: ClienteBanco;
}): Promise<NotaParaDocumentoFiscalP4> {
  const admin = input.admin ?? createAdminClient();
  const orderIdNexus = await resolverPedidoNexusP4(admin, input.organizationId, input.orderId);
  if (!orderIdNexus) throw new PedidoNaoEncontradoP4Error();
  const { data: pedido, error } = await admin
    .from("commercial_orders")
    .select("id")
    .eq("id", orderIdNexus)
    .eq("organization_id", input.organizationId)
    .maybeSingle();
  if (error) throw new CargaIndisponivelP4Error();
  if (!pedido) throw new PedidoNaoEncontradoP4Error();
  const nota = await buscarNotaDoPedidoP4(admin, input.organizationId, orderIdNexus);
  if (!nota) throw new ValidacaoP4Error("Pedido ainda sem nota fiscal.");
  if (typeof nota.xml !== "string" || nota.xml.trim().length === 0) {
    throw new ValidacaoP4Error("Nota ainda sem XML autorizado.");
  }
  return { serie: nota.serie, numero: nota.numero, xml: nota.xml };
}
