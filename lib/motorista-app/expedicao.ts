/**
 * “Minhas entregas” do app motorista — leitura derivada do domínio Expedição.
 *
 * Não existe tabela `manifests`: o manifest é a CARGA vistas pelo motorista do
 * token, sempre com escopo DENTRO da carga (não na carga inteira). A atribuição
 * de cada pedido é resolvida nesta ordem:
 *   1. `shipment_orders.motorista_id` explícito (prevalece sobre o resto);
 *   2. `shipment_orders.veiculo_id` → snapshot ativo `veiculos[].motorista_id`;
 *   3. destino/parada do snapshot ativo (`paradas_detalhe.destination_id` ou
 *      `paradas` com a chave do destino) → veículo/motorista da parada;
 *   4. apenas em carga legada SEM nenhuma atribuição explícita: alias
 *      org-scoped exclusivo em `fleet_driver_aliases` casa `motorista_nome`.
 * Carga com mais de um motorista: cada um vê apenas as próprias paradas/pedidos
 * (e itens deles), e mutações de pedido são recusadas em 404 se o pedido for de
 * outro motorista da mesma organização.
 *
 * Toda consulta usa service role com `organization_id` explícito e o driver do
 * token; nada de listagem org-wide.
 */
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

import { carregarCargaComParadas } from "@/app/api/v1/shipments/[id]/rota/_carga";
import { chaveDaGrafia } from "@/lib/frota/grafia";
import type { ContextoMotorista } from "@/lib/motorista-app/guard";

export interface ManifestResumo {
  id: string;
  numero: number;
  status: "active" | "in_progress" | "completed" | "cancelled";
  status_carga: string;
  revision: number;
  rota_versao_confirmada: number | null;
  rota_confirmada_em: string | null;
  scheduled_date: string | null;
  started_at: string | null;
  completed_at: string | null;
  driver_id: string;
  driver_name: string;
  vehicle: { id: string | null; placa: string | null; tipo: string | null } | null;
  total_distance_m: number | null;
  total_duration_s: number | null;
  stops_count: number;
  orders_count: number;
  delivered_count: number;
  pending_count: number;
}

export interface StopManifesto {
  id: string;
  sequence: number;
  status: "pending" | "arrived" | "completed";
  place: {
    id: string;
    name: string;
    address: string | null;
    number: string | null;
    city: string | null;
    province: string | null;
    postal_code: string | null;
    phone: string | null;
    location: { type: "Point"; coordinates: [number, number] } | null;
  };
  orders: Array<{
    id: string;
    order_id: string;
    shipment_order_id: string;
    numero: number;
    status: string;
    total_cents: number;
  }>;
  order: StopManifesto["orders"][number] | null;
  itens: Array<{ codigo: string; nome: string; quantidade: number }>;
  pod_required: false;
  pod_method: null;
}

export interface ManifestDetalhe extends ManifestResumo {
  stops: StopManifesto[];
}

interface LinhaCarga {
  id: string;
  numero: number;
  status: string;
  placa: string | null;
  veiculo_tipo: string | null;
  motorista_nome: string | null;
  rota_versao: number;
  rota_versao_confirmada: number | null;
  rota_confirmada_em: string | null;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
  saida_prevista: string | null;
  distancia_m: number | null;
  duracao_s: number | null;
  rota_geojson: { geometria?: [number, number][]; provedor?: string } | null;
}

export interface PedidoEscopo {
  id: string;
  shipment_id: string;
  order_id: string;
  status: string;
  destination_id: string | null;
  motorista_id: string | null;
  veiculo_id: string | null;
}

interface VeiculoEscopo {
  veiculo_id?: string | null;
  motorista_id?: string | null;
  placa?: string | null;
  paradas?: string[];
  paradas_detalhe?: Array<{
    chave?: string;
    destination_id?: string | null;
  }>;
  geometria?: [number, number][];
  distancia_m?: number | null;
  duracao_s?: number | null;
}

interface LinhaSnapshot {
  shipment_id: string;
  veiculos: VeiculoEscopo[];
  distancia_m: number | null;
  duracao_s: number | null;
  criado_em: string;
}

export interface EscopoCargaMotorista {
  shipmentId: string;
  carga: LinhaCarga;
  status: string;
  pedidos: PedidoEscopo[];
  pedidosPermitidos: Set<string>;
}

const COLUNAS_CARGA =
  "id, numero, status, placa, veiculo_tipo, motorista_nome, rota_versao, rota_versao_confirmada, rota_confirmada_em, started_at, finished_at, created_at, saida_prevista, distancia_m, duracao_s, rota_geojson";

const STATUS_CARGAS_DO_MOTORISTA = ["montando", "em_rota", "concluida"];

export function statusDoManifesto(status: string): ManifestResumo["status"] {
  if (status === "em_rota") return "in_progress";
  if (status === "concluida") return "completed";
  if (status === "cancelada") return "cancelled";
  return "active";
}

/**
 * Regra pura de atribuição de pedidos dentro de UMA carga.
 *
 * Exportada para teste unitário com 2 motoristas: é a fonte única que impede
 * um motorista de receber parada/item/pedido do veículo do outro.
 */
export function calcularPedidosPermitidosDoMotorista(args: {
  driverId: string;
  ordens: Array<
    Pick<PedidoEscopo, "id" | "motorista_id" | "veiculo_id" | "destination_id">
  >;
  veiculos: VeiculoEscopo[];
  chavesPorDestino: Record<string, string | undefined>;
  aliasMatch: boolean;
}): Set<string> {
  const { driverId, ordens, veiculos, chavesPorDestino, aliasMatch } = args;
  const temExplicita =
    veiculos.some((v) => v.motorista_id != null) ||
    ordens.some((o) => o.motorista_id != null);

  const permitidos = new Set<string>();
  if (!temExplicita) {
    if (aliasMatch) {
      for (const o of ordens) permitidos.add(o.id);
    }
    return permitidos;
  }

  const motoristasDoSnapshot = new Set(
    veiculos.map((v) => v.motorista_id).filter((v): v is string => Boolean(v)),
  );
  const motoristasDosPedidos = new Set(
    ordens.map((o) => o.motorista_id).filter((v): v is string => Boolean(v)),
  );

  for (const order of ordens) {
    // 1) Atribuição explícita do pedido prevalece.
    if (order.motorista_id != null) {
      if (order.motorista_id === driverId) permitidos.add(order.id);
      continue;
    }

    // 2) Veículo do pedido no snapshot ativo.
    if (order.veiculo_id != null) {
      const veiculo = veiculos.find((v) => v.veiculo_id === order.veiculo_id);
      if (veiculo) {
        if (veiculo.motorista_id === driverId) permitidos.add(order.id);
        continue;
      }
    }

    // 3) Destino/parada atribuída a um veículo do snapshot.
    const chave = order.destination_id ? chavesPorDestino[order.destination_id] : undefined;
    const veiculosDaParada = veiculos.filter((v) => {
      const noDetalhe = (v.paradas_detalhe ?? []).some(
        (d) => d.destination_id != null && d.destination_id === order.destination_id,
      );
      const naParada = Boolean(chave) && Array.isArray(v.paradas) && v.paradas.includes(chave!);
      return noDetalhe || naParada;
    });
    if (veiculosDaParada.length > 0) {
      if (veiculosDaParada.some((v) => v.motorista_id === driverId)) permitidos.add(order.id);
      continue;
    }

    // 4) Fallback só quando há UM motorista no snapshot (distribuição single),
    //    sem nenhum pedido atribuído a outro motorista.
    if (
      motoristasDoSnapshot.size === 1 &&
      motoristasDoSnapshot.has(driverId) &&
      [...motoristasDosPedidos].every((m) => m === driverId)
    ) {
      permitidos.add(order.id);
    }
  }

  return permitidos;
}

async function carregarLinhaCarga(
  admin: SupabaseClient,
  organizationId: string,
  shipmentId: string,
): Promise<LinhaCarga | null> {
  const { data } = await admin
    .from("shipments")
    .select(COLUNAS_CARGA)
    .eq("organization_id", organizationId)
    .eq("id", shipmentId)
    .maybeSingle();
  return (data as unknown as LinhaCarga) ?? null;
}

/**
 * Resolve a carga + o conjunto exato de `shipment_orders.id` do motorista do
 * token. É a porta única para projeções, detalhe, stops e mutações.
 */
export async function resolverEscopoCarga(
  admin: SupabaseClient,
  organizationId: string,
  driverId: string,
  shipmentId: string,
): Promise<EscopoCargaMotorista | null> {
  const carga = await carregarLinhaCarga(admin, organizationId, shipmentId);
  if (!carga) return null;

  const [ordensRes, snapRes] = await Promise.all([
    admin
      .from("shipment_orders")
      .select("id, shipment_id, order_id, status, destination_id, motorista_id, veiculo_id")
      .eq("organization_id", organizationId)
      .eq("shipment_id", shipmentId),
    admin
      .from("shipment_route_versions")
      .select("veiculos")
      .eq("organization_id", organizationId)
      .eq("shipment_id", shipmentId)
      .eq("ativa", true)
      .order("criado_em", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  const pedidos = (ordensRes.data ?? []) as unknown as PedidoEscopo[];
  const veiculosRaw = (snapRes.data as unknown as { veiculos?: unknown } | null)?.veiculos;
  const veiculos = Array.isArray(veiculosRaw) ? (veiculosRaw as VeiculoEscopo[]) : [];

  const idsDestinos = [
    ...new Set(pedidos.map((p) => p.destination_id).filter((v): v is string => Boolean(v))),
  ];
  const chavesPorDestino: Record<string, string | undefined> = {};
  if (idsDestinos.length > 0) {
    const { data: destinos } = await admin
      .from("shipment_destinations")
      .select("id, chave")
      .eq("organization_id", organizationId)
      .in("id", idsDestinos);
    for (const d of (destinos ?? []) as unknown as Array<{ id: string; chave: string | null }>) {
      chavesPorDestino[d.id] = d.chave ?? undefined;
    }
  }

  const temExplicita =
    veiculos.some((v) => v.motorista_id != null) ||
    pedidos.some((o) => o.motorista_id != null);
  let aliasMatch = false;
  if (!temExplicita && carga.motorista_nome) {
    const chave = chaveDaGrafia(carga.motorista_nome);
    if (chave) {
      const { data: aliases } = await admin
        .from("fleet_driver_aliases")
        .select("chave_normalizada")
        .eq("organization_id", organizationId)
        .eq("driver_id", driverId);
      aliasMatch = ((aliases ?? []) as unknown as Array<{ chave_normalizada: string }>).some(
        (a) => a.chave_normalizada === chave,
      );
    }
  }

  const pedidosPermitidos = calcularPedidosPermitidosDoMotorista({
    driverId,
    ordens: pedidos,
    veiculos,
    chavesPorDestino,
    aliasMatch,
  });

  return {
    shipmentId,
    carga,
    status: carga.status,
    pedidos,
    pedidosPermitidos,
  };
}

export async function idsDeCargasDoMotorista(
  admin: SupabaseClient,
  organizationId: string,
  driverId: string,
): Promise<string[]> {
  const [snaps, itens, aliases] = await Promise.all([
    admin
      .from("shipment_route_versions")
      .select("shipment_id, veiculos")
      .eq("organization_id", organizationId)
      .eq("ativa", true),
    admin
      .from("shipment_orders")
      .select("shipment_id")
      .eq("organization_id", organizationId)
      .eq("motorista_id", driverId),
    admin
      .from("fleet_driver_aliases")
      .select("chave_normalizada")
      .eq("organization_id", organizationId)
      .eq("driver_id", driverId),
  ]);

  const candidatos = new Set<string>();
  for (const row of (snaps.data ?? []) as unknown as Array<{ shipment_id: string; veiculos: unknown }>) {
    const veiculos = Array.isArray(row.veiculos) ? (row.veiculos as VeiculoEscopo[]) : [];
    if (veiculos.some((v) => v.motorista_id === driverId)) candidatos.add(row.shipment_id);
  }
  for (const row of (itens.data ?? []) as unknown as Array<{ shipment_id: string }>) {
    candidatos.add(row.shipment_id);
  }

  const chavesDeAlias = new Set(
    ((aliases.data ?? []) as unknown as Array<{ chave_normalizada: string }>)
      .map((a) => a.chave_normalizada)
      .filter(Boolean),
  );
  if (chavesDeAlias.size > 0) {
    const { data: cargas } = await admin
      .from("shipments")
      .select("id, motorista_nome")
      .eq("organization_id", organizationId)
      .not("motorista_nome", "is", null)
      .in("status", STATUS_CARGAS_DO_MOTORISTA);
    for (const c of (cargas ?? []) as unknown as Array<{ id: string; motorista_nome: string | null }>) {
      const chave = chaveDaGrafia(c.motorista_nome);
      if (chave && chavesDeAlias.has(chave)) candidatos.add(c.id);
    }
  }

  // Confirma que o motorista tem pelo menos um pedido permitido dentro da
  // carga — veículo no snapshot sem pedido do driver não abre a carga inteira.
  const confirmados: string[] = [];
  for (const id of candidatos) {
    const escopo = await resolverEscopoCarga(admin, organizationId, driverId, id);
    if (escopo && escopo.pedidosPermitidos.size > 0) confirmados.push(id);
  }
  return confirmados;
}

export async function motoristaTemCarga(
  admin: SupabaseClient,
  organizationId: string,
  driverId: string,
  shipmentId: string,
): Promise<boolean> {
  const escopo = await resolverEscopoCarga(admin, organizationId, driverId, shipmentId);
  return Boolean(escopo && escopo.pedidosPermitidos.size > 0);
}

async function carregarCargaDoMotorista(
  admin: SupabaseClient,
  organizationId: string,
  driverId: string,
  shipmentId: string,
): Promise<LinhaCarga | null> {
  const escopo = await resolverEscopoCarga(admin, organizationId, driverId, shipmentId);
  if (!escopo || escopo.pedidosPermitidos.size === 0) return null;
  return escopo.carga;
}

function veiculoDoMotorista(
  veiculos: VeiculoEscopo[] | undefined,
  driverId: string,
): VeiculoEscopo | undefined {
  return (veiculos ?? []).find((v) => v.motorista_id === driverId);
}

function resumoDe(
  carga: LinhaCarga,
  pedidosPermitidos: Array<Pick<PedidoEscopo, "shipment_id" | "status" | "destination_id">>,
  snapshots: LinhaSnapshot[],
  ctx: ContextoMotorista,
): ManifestResumo {
  const snapshot = snapshots.find((s) => s.shipment_id === carga.id);
  const veiculo = veiculoDoMotorista(snapshot?.veiculos, ctx.driverId);
  const ordens = pedidosPermitidos.filter((p) => p.shipment_id === carga.id);
  const stops = new Set(ordens.map((p) => p.destination_id ?? "sem-destino"));
  const total = ordens.length;
  const entregues = ordens.filter((p) => p.status === "entregue").length;
  const pendentes = ordens.filter((p) =>
    ["na_carga", "em_rota", "em_atendimento"].includes(p.status),
  ).length;

  return {
    id: carga.id,
    numero: carga.numero,
    status: statusDoManifesto(carga.status),
    status_carga: carga.status,
    revision: carga.rota_versao,
    rota_versao_confirmada: carga.rota_versao_confirmada,
    rota_confirmada_em: carga.rota_confirmada_em,
    scheduled_date: (carga.started_at ?? carga.created_at ?? "").slice(0, 10) || null,
    started_at: carga.started_at,
    completed_at: carga.finished_at,
    driver_id: ctx.driverId,
    driver_name: carga.motorista_nome ?? ctx.driver.nome,
    vehicle: veiculo
      ? {
          id: veiculo.veiculo_id ?? null,
          placa: veiculo.placa ?? carga.placa ?? null,
          tipo: carga.veiculo_tipo ?? null,
        }
      : carga.placa
        ? { id: null, placa: carga.placa, tipo: carga.veiculo_tipo ?? null }
        : null,
    total_distance_m: veiculo?.distancia_m ?? snapshot?.distancia_m ?? carga.distancia_m ?? null,
    total_duration_s: veiculo?.duracao_s ?? snapshot?.duracao_s ?? carga.duracao_s ?? null,
    stops_count: stops.size,
    orders_count: total,
    delivered_count: entregues,
    pending_count: pendentes,
  };
}

export async function listarManifestos(
  admin: SupabaseClient,
  ctx: ContextoMotorista,
  opts: { pagina: number; limite: number },
): Promise<{ itens: ManifestResumo[]; total: number; pagina: number; limite: number; tem_mais: boolean }> {
  const ids = await idsDeCargasDoMotorista(admin, ctx.organizationId, ctx.driverId);
  if (ids.length === 0) {
    return { itens: [], total: 0, pagina: opts.pagina, limite: opts.limite, tem_mais: false };
  }

  const { data: cargasRaw } = await admin
    .from("shipments")
    .select(COLUNAS_CARGA)
    .eq("organization_id", ctx.organizationId)
    .in("id", ids)
    .in("status", STATUS_CARGAS_DO_MOTORISTA)
    .order("created_at", { ascending: false });

  const cargas = (cargasRaw ?? []) as unknown as LinhaCarga[];
  if (cargas.length === 0) {
    return { itens: [], total: 0, pagina: opts.pagina, limite: opts.limite, tem_mais: false };
  }
  const idsVisiveis = cargas.map((c) => c.id);

  const [pedidosRes, snapshotsRes] = await Promise.all([
    admin
      .from("shipment_orders")
      .select("id, shipment_id, status, destination_id, motorista_id")
      .eq("organization_id", ctx.organizationId)
      .in("shipment_id", idsVisiveis),
    admin
      .from("shipment_route_versions")
      .select("shipment_id, veiculos, distancia_m, duracao_s, criado_em")
      .eq("organization_id", ctx.organizationId)
      .in("shipment_id", idsVisiveis)
      .eq("ativa", true)
      .order("criado_em", { ascending: false }),
  ]);
  const pedidos = (pedidosRes.data ?? []) as unknown as Array<
    Pick<PedidoEscopo, "id" | "shipment_id" | "status" | "destination_id" | "motorista_id">
  >;
  const snapshots = (snapshotsRes.data ?? []) as unknown as LinhaSnapshot[];

  const permitidosPorCarga = new Map<string, Set<string>>();
  for (const carga of cargas) {
    const escopo = await resolverEscopoCarga(admin, ctx.organizationId, ctx.driverId, carga.id);
    permitidosPorCarga.set(carga.id, escopo?.pedidosPermitidos ?? new Set());
  }
  const todos = cargas.map((carga) => {
    const permitidos = permitidosPorCarga.get(carga.id) ?? new Set<string>();
    return resumoDe(
      carga,
      pedidos.filter((p) => p.shipment_id === carga.id && permitidos.has(p.id)),
      snapshots,
      ctx,
    );
  });
  const total = todos.length;
  const inicio = (opts.pagina - 1) * opts.limite;
  const itens = todos.slice(inicio, inicio + opts.limite);
  return { itens, total, pagina: opts.pagina, limite: opts.limite, tem_mais: inicio + itens.length < total };
}

export async function carregarManifestoDetalhe(
  admin: SupabaseClient,
  ctx: ContextoMotorista,
  shipmentId: string,
): Promise<ManifestDetalhe | null> {
  const escopo = await resolverEscopoCarga(admin, ctx.organizationId, ctx.driverId, shipmentId);
  if (!escopo || escopo.pedidosPermitidos.size === 0) return null;
  const carga = escopo.carga;
  const permitidos = escopo.pedidosPermitidos;

  const dados = await carregarCargaComParadas(
    admin as unknown as Parameters<typeof carregarCargaComParadas>[0],
    ctx.organizationId,
    shipmentId,
  );
  if (!dados) return null;

  // Itens dos pedidos permitidos (nunca os do outro motorista na mesma parada).
  const orderIdsPermitidos = [
    ...new Set(
      escopo.pedidos
        .filter((p) => permitidos.has(p.id))
        .map((p) => p.order_id),
    ),
  ];
  const itensPorPedido = new Map<
    string,
    Array<{ produto_codigo: string | null; produto_nome: string | null; quantidade: number }>
  >();
  if (orderIdsPermitidos.length > 0) {
    const { data: itens } = await admin
      .from("commercial_order_items")
      .select("order_id, produto_codigo, produto_nome, quantidade")
      .eq("organization_id", ctx.organizationId)
      .in("order_id", orderIdsPermitidos)
      .order("posicao", { ascending: true });
    for (const it of (itens ?? []) as unknown as Array<{
      order_id: string;
      produto_codigo: string | null;
      produto_nome: string | null;
      quantidade: number;
    }>) {
      const lista = itensPorPedido.get(it.order_id) ?? [];
      lista.push({
        produto_codigo: it.produto_codigo,
        produto_nome: it.produto_nome,
        quantidade: Number(it.quantidade ?? 0),
      });
      itensPorPedido.set(it.order_id, lista);
    }
  }

  const paradasFiltradas = dados.paradas
    .map((parada) => {
      const pedidosDaParada = parada.pedidos.filter((p) => permitidos.has(p.shipment_order_id));
      if (pedidosDaParada.length === 0) return null;
      const itensAgrupados = new Map<string, { codigo: string; nome: string; quantidade: number }>();
      for (const pedido of pedidosDaParada) {
        for (const item of itensPorPedido.get(pedido.order_id) ?? []) {
          const codigo = item.produto_codigo ?? "";
          const nome = item.produto_nome ?? "";
          const chave = `${codigo}::${nome}`;
          const atual = itensAgrupados.get(chave);
          if (atual) atual.quantidade += item.quantidade;
          else itensAgrupados.set(chave, { codigo, nome, quantidade: item.quantidade });
        }
      }
      return {
        ...parada,
        pedidos: pedidosDaParada,
        itens: [...itensAgrupados.values()],
        total_cents: pedidosDaParada.reduce((soma, p) => soma + Number(p.total_cents ?? 0), 0),
      };
    })
    .filter((p): p is NonNullable<typeof p> => p !== null);

  const idsDestinos = [
    ...new Set(paradasFiltradas.map((p) => p.destination_id).filter((v): v is string => Boolean(v))),
  ];
  const destinosPorId = new Map<
    string,
    { id: string; endereco: string | null; numero: string | null; cidade: string | null; uf: string | null; cep: string | null }
  >();
  if (idsDestinos.length > 0) {
    const { data: destinos } = await admin
      .from("shipment_destinations")
      .select("id, endereco, numero, cidade, uf, cep")
      .eq("organization_id", ctx.organizationId)
      .in("id", idsDestinos);
    for (const d of (destinos ?? []) as unknown as Array<{
      id: string;
      endereco: string | null;
      numero: string | null;
      cidade: string | null;
      uf: string | null;
      cep: string | null;
    }>) {
      destinosPorId.set(d.id, d);
    }
  }

  const stops: StopManifesto[] = paradasFiltradas.map((parada, indice) => {
    const stopId =
      parada.destination_id ??
      `legacy_${createHash("sha256").update(parada.chave).digest("hex").slice(0, 16)}`;
    const statuses = parada.pedidos.map((p) => p.status);
    const status: StopManifesto["status"] = statuses.some((s) => s === "em_atendimento")
      ? "arrived"
      : statuses.length > 0 && statuses.every((s) => s === "entregue" || s === "devolvido")
        ? "completed"
        : "pending";
    const destino = parada.destination_id ? destinosPorId.get(parada.destination_id) : undefined;
    const lat = parada.latitude;
    const lng = parada.longitude;
    const orders = parada.pedidos.map((p) => ({
      id: p.order_id,
      order_id: p.order_id,
      shipment_order_id: p.shipment_order_id,
      numero: p.numero,
      status: p.status,
      total_cents: p.total_cents,
    }));
    return {
      id: stopId,
      sequence: parada.sequencia_veiculo ?? indice + 1,
      status,
      place: {
        id: stopId,
        name: parada.cliente,
        address: parada.endereco,
        number: parada.numero ?? destino?.numero ?? null,
        city: destino?.cidade ?? null,
        province: destino?.uf ?? null,
        postal_code: destino?.cep ?? null,
        phone: parada.fone,
        location:
          lat != null && lng != null ? { type: "Point", coordinates: [lng, lat] } : null,
      },
      orders,
      order: orders[0] ?? null,
      itens: parada.itens.map((i) => ({
        codigo: i.codigo,
        nome: i.nome,
        quantidade: i.quantidade,
      })),
      pod_required: false,
      pod_method: null,
    };
  });

  const pedidosPermitidos: Array<Pick<PedidoEscopo, "shipment_id" | "status" | "destination_id">> =
    paradasFiltradas.flatMap((p) =>
      p.pedidos.map((ped) => ({
        shipment_id: shipmentId,
        status: ped.status,
        destination_id: p.destination_id ?? null,
      })),
    );
  const { data: snapshots } = await admin
    .from("shipment_route_versions")
    .select("shipment_id, veiculos, distancia_m, duracao_s, criado_em")
    .eq("organization_id", ctx.organizationId)
    .eq("shipment_id", shipmentId)
    .eq("ativa", true)
    .order("criado_em", { ascending: false });

  const resumo = resumoDe(
    carga,
    pedidosPermitidos,
    (snapshots ?? []) as unknown as LinhaSnapshot[],
    ctx,
  );
  return { ...resumo, stops };
}

export async function carregarRotaDoManifesto(
  admin: SupabaseClient,
  ctx: ContextoMotorista,
  shipmentId: string,
): Promise<{
  polyline: [number, number][] | null;
  legs: unknown[];
  distance_m: number | null;
  duration_s: number | null;
  provider: string | null;
  warnings: string[];
} | null> {
  const carga = await carregarCargaDoMotorista(admin, ctx.organizationId, ctx.driverId, shipmentId);
  if (!carga) return null;

  const { data: snapshot } = await admin
    .from("shipment_route_versions")
    .select("veiculos, distancia_m, duracao_s")
    .eq("organization_id", ctx.organizationId)
    .eq("shipment_id", shipmentId)
    .eq("ativa", true)
    .order("criado_em", { ascending: false })
    .limit(1)
    .maybeSingle();
  const veiculos = ((snapshot as unknown as { veiculos?: VeiculoEscopo[] } | null)?.veiculos ?? []);
  const veiculo = veiculoDoMotorista(veiculos, ctx.driverId);
  const geometriaSnapshot =
    Array.isArray(veiculo?.geometria) && veiculo.geometria.length > 0 ? veiculo.geometria : null;
  const geometriaCarga =
    Array.isArray(carga.rota_geojson?.geometria) && carga.rota_geojson.geometria.length > 0
      ? carga.rota_geojson.geometria
      : null;
  const polyline = geometriaSnapshot ?? geometriaCarga;

  return {
    polyline,
    legs: [],
    distance_m:
      veiculo?.distancia_m ??
      (snapshot as unknown as { distancia_m?: number | null } | null)?.distancia_m ??
      carga.distancia_m ??
      null,
    duration_s:
      veiculo?.duracao_s ??
      (snapshot as unknown as { duracao_s?: number | null } | null)?.duracao_s ??
      carga.duracao_s ??
      null,
    provider: geometriaSnapshot ? "snapshot" : carga.rota_geojson?.provedor ?? null,
    warnings: polyline ? [] : ["sem_rota_salva"],
  };
}

export async function resolverStopDoMotorista(
  admin: SupabaseClient,
  ctx: ContextoMotorista,
  stopId: string,
): Promise<{ shipmentId: string; stop: StopManifesto } | null> {
  const ids = await idsDeCargasDoMotorista(admin, ctx.organizationId, ctx.driverId);
  if (ids.length === 0) return null;
  const { data: cargas } = await admin
    .from("shipments")
    .select("id")
    .eq("organization_id", ctx.organizationId)
    .in("id", ids)
    .eq("status", "em_rota");
  for (const c of (cargas ?? []) as unknown as Array<{ id: string }>) {
    const detalhe = await carregarManifestoDetalhe(admin, ctx, c.id);
    const stop = detalhe?.stops.find((s) => s.id === stopId);
    if (detalhe && stop) return { shipmentId: detalhe.id, stop };
  }
  return null;
}

export { carregarCargaDoMotorista };
