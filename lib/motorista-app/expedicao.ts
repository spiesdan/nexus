/**
 * “Minhas entregas” do app motorista — leitura derivada do domínio Expedição.
 *
 * Não existe tabela `manifests`: o manifest é a CARGA atribuída ao motorista do
 * token. A atribuição é sempre explícita:
 *   1. snapshot ativo `shipment_route_versions.veiculos[].motorista_id`;
 *   2. `shipment_orders.motorista_id`;
 *   3. alias org-scoped em `fleet_driver_aliases` com `driver_id` do token
 *      (nunca comparação de texto livre sem alias).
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

interface LinhaPedido {
  shipment_id: string;
  status: string;
  destination_id: string | null;
  motorista_id: string | null;
}

interface LinhaSnapshot {
  shipment_id: string;
  veiculos: Array<{
    veiculo_id?: string | null;
    motorista_id?: string | null;
    placa?: string | null;
    paradas?: string[];
    geometria?: [number, number][];
    distancia_m?: number | null;
    duracao_s?: number | null;
  }>;
  distancia_m: number | null;
  duracao_s: number | null;
  criado_em: string;
}

const STATUS_CARGAS_DO_MOTORISTA = ["montando", "em_rota", "concluida"];

export function statusDoManifesto(status: string): ManifestResumo["status"] {
  if (status === "em_rota") return "in_progress";
  if (status === "concluida") return "completed";
  if (status === "cancelada") return "cancelled";
  return "active";
}

function veiculoDoMotorista(
  veiculos: LinhaSnapshot["veiculos"] | undefined,
  driverId: string,
): LinhaSnapshot["veiculos"][number] | undefined {
  return (veiculos ?? []).find((v) => v.motorista_id === driverId);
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

  const ids = new Set<string>();
  for (const row of (snaps.data ?? []) as unknown as Array<{ shipment_id: string; veiculos: unknown }>) {
    const veiculos = Array.isArray(row.veiculos)
      ? (row.veiculos as Array<{ motorista_id?: string | null }>)
      : [];
    if (veiculos.some((v) => v.motorista_id === driverId)) ids.add(row.shipment_id);
  }
  for (const row of (itens.data ?? []) as unknown as Array<{ shipment_id: string }>) {
    ids.add(row.shipment_id);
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
      if (chave && chavesDeAlias.has(chave)) ids.add(c.id);
    }
  }

  return [...ids];
}

export async function motoristaTemCarga(
  admin: SupabaseClient,
  organizationId: string,
  driverId: string,
  shipmentId: string,
): Promise<boolean> {
  const { data: carga } = await admin
    .from("shipments")
    .select("id, motorista_nome")
    .eq("organization_id", organizationId)
    .eq("id", shipmentId)
    .maybeSingle();
  if (!carga) return false;

  const [snap, item, aliases] = await Promise.all([
    admin
      .from("shipment_route_versions")
      .select("veiculos")
      .eq("organization_id", organizationId)
      .eq("shipment_id", shipmentId)
      .eq("ativa", true)
      .order("criado_em", { ascending: false })
      .limit(1)
      .maybeSingle(),
    admin
      .from("shipment_orders")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("shipment_id", shipmentId)
      .eq("motorista_id", driverId)
      .limit(1)
      .maybeSingle(),
    admin
      .from("fleet_driver_aliases")
      .select("chave_normalizada")
      .eq("organization_id", organizationId)
      .eq("driver_id", driverId),
  ]);

  if (snap.data) {
    const veiculos = (snap.data as unknown as { veiculos: unknown }).veiculos;
    if (
      Array.isArray(veiculos) &&
      (veiculos as Array<{ motorista_id?: string | null }>).some((v) => v.motorista_id === driverId)
    ) {
      return true;
    }
  }
  if (item.data) return true;

  const nome = (carga as { motorista_nome?: string | null }).motorista_nome;
  if (nome) {
    const chave = chaveDaGrafia(nome);
    if (
      chave &&
      ((aliases.data ?? []) as unknown as Array<{ chave_normalizada: string }>).some(
        (a) => a.chave_normalizada === chave,
      )
    ) {
      return true;
    }
  }
  return false;
}

async function carregarCargaDoMotorista(
  admin: SupabaseClient,
  organizationId: string,
  driverId: string,
  shipmentId: string,
): Promise<LinhaCarga | null> {
  if (!(await motoristaTemCarga(admin, organizationId, driverId, shipmentId))) return null;
  const { data } = await admin
    .from("shipments")
    .select(
      "id, numero, status, placa, veiculo_tipo, motorista_nome, rota_versao, rota_versao_confirmada, rota_confirmada_em, started_at, finished_at, created_at, saida_prevista, distancia_m, duracao_s, rota_geojson",
    )
    .eq("organization_id", organizationId)
    .eq("id", shipmentId)
    .maybeSingle();
  return (data as unknown as LinhaCarga) ?? null;
}

function resumoDe(
  carga: LinhaCarga,
  pedidos: LinhaPedido[],
  snapshots: LinhaSnapshot[],
  ctx: ContextoMotorista,
): ManifestResumo {
  const snapshot = snapshots.find((s) => s.shipment_id === carga.id);
  const veiculo = veiculoDoMotorista(snapshot?.veiculos, ctx.driverId);
  const meusPedidos = pedidos.filter((p) => p.shipment_id === carga.id);
  const ordens = meusPedidos.length > 0 ? meusPedidos : pedidos.filter(() => false);
  const stops = new Set(
    ordens.map((p) => p.destination_id ?? `sem-destino:${p.shipment_id}`),
  );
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
    .select(
      "id, numero, status, placa, veiculo_tipo, motorista_nome, rota_versao, rota_versao_confirmada, rota_confirmada_em, started_at, finished_at, created_at, saida_prevista, distancia_m, duracao_s, rota_geojson",
    )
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
      .select("shipment_id, status, destination_id, motorista_id")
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
  const pedidos = ((pedidosRes.data ?? []) as unknown as LinhaPedido[]);
  const snapshots = ((snapshotsRes.data ?? []) as unknown as LinhaSnapshot[]);

  const todos = cargas.map((c) => resumoDe(c, pedidos, snapshots, ctx));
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
  const carga = await carregarCargaDoMotorista(admin, ctx.organizationId, ctx.driverId, shipmentId);
  if (!carga) return null;

  const dados = await carregarCargaComParadas(
    admin as unknown as Parameters<typeof carregarCargaComParadas>[0],
    ctx.organizationId,
    shipmentId,
  );
  if (!dados) return null;

  const idsDestinos = [
    ...new Set(dados.paradas.map((p) => p.destination_id).filter((v): v is string => Boolean(v))),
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

  const stops: StopManifesto[] = dados.paradas.map((parada, indice) => {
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

  const pedidos: LinhaPedido[] = dados.paradas.flatMap((p) =>
    p.pedidos.map((ped) => ({
      shipment_id: shipmentId,
      status: ped.status,
      destination_id: p.destination_id ?? null,
      motorista_id: null,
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
    pedidos,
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
  const veiculos = ((snapshot as unknown as { veiculos?: LinhaSnapshot["veiculos"] } | null)?.veiculos ?? []);
  const veiculo = veiculoDoMotorista(veiculos, ctx.driverId);
  const geometriaSnapshot = Array.isArray(veiculo?.geometria) && veiculo.geometria.length > 0 ? veiculo.geometria : null;
  const geometriaCarga =
    Array.isArray(carga.rota_geojson?.geometria) && carga.rota_geojson.geometria.length > 0
      ? carga.rota_geojson.geometria
      : null;
  const polyline = geometriaSnapshot ?? geometriaCarga;

  return {
    polyline,
    legs: [],
    distance_m: veiculo?.distancia_m ?? (snapshot as unknown as { distancia_m?: number | null } | null)?.distancia_m ?? carga.distancia_m ?? null,
    duration_s: veiculo?.duracao_s ?? (snapshot as unknown as { duracao_s?: number | null } | null)?.duracao_s ?? carga.duracao_s ?? null,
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
