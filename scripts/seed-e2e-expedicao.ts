/**
 * CENÁRIO MÍNIMO DA EXPEDIÇÃO PARA A CAPTURA VISUAL.
 *
 * A captura de tela vazia não prova o critério de aceite: o que o dono precisa
 * ver é o selo "Publicada" numa carga que saiu e o "Proposta/Publicar" numa
 * carga em montagem — além da fila da nova carga com volume suficiente para a
 * paginação aparecer.
 *
 * Este seed cria, na organização de teste do e2e:
 *
 *   1. uma carga `montando` com 3 pedidos → a tela deve mostrar "Proposta" e o
 *      botão "Publicar" (selo NUNCA "Publicada");
 *   2. uma carga `em_rota` com 2 pedidos e `started_at` → selo "Publicada";
 *   3. 205 pedidos elegíveis (`aprovado`) para a fila da nova carga, o que
 *      passa do limite de 200 e faz a contagem/paginação aparecer.
 *
 * Idempotente: apaga o que ele mesmo criou (marcador em `observacoes` e os
 * números 9001/9002) antes de inserir de novo. Só roda contra o Supabase LOCAL
 * do e2e (`credenciaisSupabaseDeTeste` recusa destino remoto no fallback).
 *
 * Saída: uma linha `ROTAS_EXTRA=/app/expedicao/<id>,/app/expedicao/<id>` para o
 * workflow anexar às rotas da captura, além de
 * `docs/auditoria/capturas/ids-cargas.json`.
 */
import { writeFileSync } from "node:fs";
import path from "node:path";

import { anunciarDestino, credenciaisSupabaseDeTeste } from "./lib/env-de-teste";

const ORG_SLUG = "e2e-test-org";
const MARCADOR = "seed-e2e-expedicao";
const NUMEROS_DAS_CARGAS = [9001, 9002, 9003] as const;
const PRIMEIRO_PEDIDO = 9001;
const TOTAL_DE_PEDIDOS = 205;

async function main(): Promise<void> {
  const { createClient } = await import("@supabase/supabase-js");
  const credenciais = credenciaisSupabaseDeTeste();
  anunciarDestino("seed-e2e-expedicao", credenciais);
  const db = createClient(credenciais.url, credenciais.serviceRole, {
    auth: { persistSession: false },
  });

  const { data: org, error: erroOrg } = await db
    .from("organizations")
    .select("id")
    .eq("slug", ORG_SLUG)
    .maybeSingle();
  if (erroOrg) throw new Error(`organizações: ${erroOrg.message}`);
  if (!org) throw new Error(`organização ${ORG_SLUG} não existe — rode seed-e2e-credentials antes`);

  const orgId = org.id as string;

  // ── Limpa o que ESTE seed criou (e só isso) ───────────────────────────────
  // Eventos de auditoria sintéticos do seed (marcados em metadata.origem) — a
  // timeline real da carga 9002 precisa de um evento legível com detalhes.
  const { error: erroAuditAntigo } = await db
    .from("api_audit_log")
    .delete()
    .eq("organization_id", orgId)
    .filter("metadata->>origem", "eq", MARCADOR);
  if (erroAuditAntigo) throw new Error(`limpar auditoria do seed: ${erroAuditAntigo.message}`);
  const { data: antigas } = await db
    .from("shipments")
    .select("id")
    .eq("organization_id", orgId)
    .in("numero", [...NUMEROS_DAS_CARGAS]);
  const idsAntigos = (antigas ?? []).map((s) => s.id as string);
  if (idsAntigos.length > 0) {
    const { error } = await db.from("shipment_orders").delete().in("shipment_id", idsAntigos);
    if (error) throw new Error(`limpar paradas: ${error.message}`);
    const { error: erroCargas } = await db.from("shipments").delete().in("id", idsAntigos);
    if (erroCargas) throw new Error(`limpar cargas: ${erroCargas.message}`);
  }
  const { error: erroPedidos } = await db
    .from("commercial_orders")
    .delete()
    .eq("organization_id", orgId)
    .eq("observacoes", MARCADOR);
  if (erroPedidos) throw new Error(`limpar pedidos: ${erroPedidos.message}`);
  // Contatos também são deste seed: sem esta limpeza, cada execução deixaria
  // mais 205 "Cliente E2E Expedição…" na base (o QA pegou no #1004).
  const { error: erroContatosAntigos } = await db
    .from("contacts")
    .delete()
    .eq("organization_id", orgId)
    .eq("source", MARCADOR);
  if (erroContatosAntigos) throw new Error(`limpar contatos: ${erroContatosAntigos.message}`);

  // ── Contatos (endereço preenchido: a parada tem para onde ir) ─────────────
  const contatos = Array.from({ length: TOTAL_DE_PEDIDOS }, (_, i) => ({
    organization_id: orgId,
    name: `Cliente E2E Expedição ${String(i + 1).padStart(3, "0")}`,
    display_name: `Cliente E2E ${String(i + 1).padStart(3, "0")}`,
    logradouro: "Rua Antônio Liller",
    numero_end: String(100 + i),
    bairro: "Alto das Palmeiras",
    cidade: "Canoinhas",
    uf: "SC",
    cep: "89462-180",
    source: MARCADOR,
  }));
  const { data: contatosCriados, error: erroContatos } = await db
    .from("contacts")
    .insert(contatos)
    .select("id");
  if (erroContatos) throw new Error(`contatos: ${erroContatos.message}`);
  const idsContatos = (contatosCriados ?? []).map((c) => c.id as string);

  // ── Pedidos elegíveis (205 > o limite de 200 da fila) ────────────────────
  const pedidos = Array.from({ length: TOTAL_DE_PEDIDOS }, (_, i) => ({
    organization_id: orgId,
    numero: PRIMEIRO_PEDIDO + i,
    contact_id: idsContatos[i] ?? null,
    cliente_nome: `Cliente E2E Expedição ${String(i + 1).padStart(3, "0")}`,
    status: "aprovado",
    origem: "semente",
    moeda: "BRL",
    subtotal_cents: 10_000 + i,
    total_cents: 10_000 + i,
    endereco_entrega: `Rua Antônio Liller, ${100 + i} — Alto das Palmeiras, Canoinhas/SC`,
    observacoes: MARCADOR,
  }));
  // Pedido EM ORÇAMENTO para a captura da lista (pill "Em orçamento"): status
  // `rascunho`, fora da fila elegível, então o 205 continua 205.
  const PEDIDO_ORCAMENTO = PRIMEIRO_PEDIDO + TOTAL_DE_PEDIDOS + 2;
  pedidos.push({
    organization_id: orgId,
    numero: PEDIDO_ORCAMENTO,
    contact_id: idsContatos[1] ?? null,
    cliente_nome: "Cliente E2E Em Orçamento",
    status: "rascunho",
    origem: "semente",
    moeda: "BRL",
    subtotal_cents: 8_800,
    total_cents: 8_800,
    endereco_entrega: "Rua Antônio Liller, 101 — Alto das Palmeiras, Canoinhas/SC",
    observacoes: MARCADOR,
  });
  // Pedido da carga SEM EQUIPE: `em_analise` NÃO entra na fila elegível, então
  // o 205 da captura continua 205. Ele existe para o estado bloqueado do
  // publicar (Falta motorista) aparecer na imagem.
  const PEDIDO_SEM_EQUIPE = PRIMEIRO_PEDIDO + TOTAL_DE_PEDIDOS;
  pedidos.push({
    organization_id: orgId,
    numero: PEDIDO_SEM_EQUIPE,
    contact_id: idsContatos[0] ?? null,
    cliente_nome: "Cliente E2E Sem Equipe",
    status: "em_analise",
    origem: "semente",
    moeda: "BRL",
    subtotal_cents: 9_900,
    total_cents: 9_900,
    endereco_entrega: "Rua Antônio Liller, 100 — Alto das Palmeiras, Canoinhas/SC",
    observacoes: MARCADOR,
  });
  const { data: pedidosCriados, error: erroPedidosCriados } = await db
    .from("commercial_orders")
    .insert(pedidos)
    .select("id, numero");
  if (erroPedidosCriados) throw new Error(`pedidos: ${erroPedidosCriados.message}`);
  const idsPorNumero = new Map(
    (pedidosCriados ?? []).map((p) => [p.numero as number, p.id as string]),
  );
  const pedido = (n: number): string => {
    const id = idsPorNumero.get(n);
    if (!id) throw new Error(`pedido ${n} não voltou no insert`);
    return id;
  };

  // ── As duas cargas ───────────────────────────────────────────────────────
  const { data: cargasCriadas, error: erroCargasCriadas } = await db
    .from("shipments")
    .insert([
      {
        organization_id: orgId,
        numero: NUMEROS_DAS_CARGAS[0],
        placa: "ABC1D23",
        veiculo_tipo: "Fiorino",
        motorista_nome: "E2E Motorista",
        status: "montando",
        // O insert em lote usa a UNIÃO das chaves: omitir aqui manda NULL e
        // viola o NOT NULL de `rota_versao`. Explícito nas duas cargas.
        rota_versao: 0,
      },
      {
        organization_id: orgId,
        numero: NUMEROS_DAS_CARGAS[1],
        placa: "XYZ9K88",
        veiculo_tipo: "HR",
        motorista_nome: "E2E Motorista",
        status: "em_rota",
        started_at: new Date(Date.now() - 3_600_000).toISOString(),
        rota_em: new Date(Date.now() - 3_600_000).toISOString(),
        rota_versao: 1,
      },
      {
        // SEM EQUIPE de propósito: é a captura do botão bloqueado com motivo.
        organization_id: orgId,
        numero: NUMEROS_DAS_CARGAS[2],
        status: "montando",
        rota_versao: 0,
      },
    ])
    .select("id, numero");
  if (erroCargasCriadas) throw new Error(`cargas: ${erroCargasCriadas.message}`);
  const idDaMontando = cargasCriadas?.find((c) => c.numero === NUMEROS_DAS_CARGAS[0])?.id as string;
  const idDaPublicada = cargasCriadas?.find((c) => c.numero === NUMEROS_DAS_CARGAS[1])?.id as string;
  const idDaSemEquipe = cargasCriadas?.find((c) => c.numero === NUMEROS_DAS_CARGAS[2])?.id as string;
  if (!idDaMontando || !idDaPublicada || !idDaSemEquipe)
    throw new Error("as cargas não voltaram no insert");

  const paradas = [
    // Montando: 3 pedidos, ordem ainda NÃO publicada.
    { shipment_id: idDaMontando, order_id: pedido(PRIMEIRO_PEDIDO + 0), sequencia: 1, status: "na_carga" },
    { shipment_id: idDaMontando, order_id: pedido(PRIMEIRO_PEDIDO + 1), sequencia: 2, status: "na_carga" },
    { shipment_id: idDaMontando, order_id: pedido(PRIMEIRO_PEDIDO + 2), sequencia: 3, status: "na_carga" },
    // Publicada: 2 pedidos já na rua.
    { shipment_id: idDaPublicada, order_id: pedido(PRIMEIRO_PEDIDO + 3), sequencia: 1, status: "em_rota" },
    { shipment_id: idDaPublicada, order_id: pedido(PRIMEIRO_PEDIDO + 4), sequencia: 2, status: "em_rota" },
    // Sem equipe: uma parada, ainda sem separação — o motivo da equipe é o alvo.
    { shipment_id: idDaSemEquipe, order_id: pedido(PEDIDO_SEM_EQUIPE), sequencia: 1, status: "na_carga" },
  ].map((p) => ({ ...p, organization_id: orgId }));
  const { data: paradasCriadas, error: erroParadas } = await db
    .from("shipment_orders")
    .insert(paradas)
    .select("id, shipment_id, order_id");
  if (erroParadas) throw new Error(`paradas: ${erroParadas.message}`);
  const paradaDaPublicada = (paradasCriadas ?? []).find((p) => p.shipment_id === idDaPublicada);

  // ── Auditoria real de exemplo para a timeline (local/e2e apenas) ──────────
  // Mesmo formato que as rotas reais gravam em api_audit_log: a função SQL
  // 0396 projeta a whitelist (status_antes/depois, motivo) e a UI traduz a
  // ação pelo vocabulário de lib/audit/actions.ts.
  const agora = Date.now();
  const { error: erroAuditoria } = await db.from("api_audit_log").insert([
    {
      organization_id: orgId,
      action: "shipment.updated",
      resource_type: "shipments",
      resource_id: idDaPublicada,
      metadata: {
        origem: MARCADOR,
        shipment_id: idDaPublicada,
        status_antes: "montando",
        status_depois: "em_rota",
        motivo: "Liberada para a rua após conferência",
        campos: ["status"],
      },
      created_at: new Date(agora - 3_400_000).toISOString(),
    },
    ...(paradaDaPublicada
      ? [
          {
            organization_id: orgId,
            action: "shipment_order.separado",
            resource_type: "shipment_orders",
            resource_id: paradaDaPublicada.id as string,
            metadata: {
              origem: MARCADOR,
              shipment_id: idDaPublicada,
              order_id: paradaDaPublicada.order_id as string,
            },
            created_at: new Date(agora - 3_450_000).toISOString(),
          },
        ]
      : []),
  ]);
  if (erroAuditoria) throw new Error(`auditoria do seed: ${erroAuditoria.message}`);

  // ── Saída para o workflow e para o artefato ──────────────────────────────
  // A raiz mostra a carga; o SELO (Proposta/Publicada) mora na subtela /rota.
  // As quatro entram na captura: as duas raízes e as duas rotas.
  const rotas = [
    `/app/expedicao/${idDaMontando}`,
    `/app/expedicao/${idDaPublicada}`,
    `/app/expedicao/${idDaMontando}/rota`,
    `/app/expedicao/${idDaPublicada}/rota`,
    `/app/expedicao/${idDaSemEquipe}/rota`,
  ];
  writeFileSync(
    path.join(process.cwd(), "docs", "auditoria", "capturas", "ids-cargas.json"),
    `${JSON.stringify({ montando: idDaMontando, publicada: idDaPublicada, semEquipe: idDaSemEquipe, pedidos: TOTAL_DE_PEDIDOS }, null, 2)}\n`,
  );
  console.log(`[seed-expedicao] org=${orgId} pedidos=${TOTAL_DE_PEDIDOS}`);
  console.log(`[seed-expedicao] montando=${idDaMontando} publicada=${idDaPublicada}`);
  console.log(`ROTAS_EXTRA=${rotas.join(",")}`);
}

main().catch((erro) => {
  console.error(erro instanceof Error ? erro.message : erro);
  process.exit(1);
});
