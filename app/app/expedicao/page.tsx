import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { traduzir } from "@/lib/i18n/dicionario";
import { cidadesDaCarga } from "@/lib/expedicao/cidades-da-carga";
import { carregarContatosDaEntrega } from "@/lib/expedicao/endereco-da-entrega";
import { calcularSituacaoDaExpedicao } from "@/lib/expedicao/situacao-da-expedicao";
import { calcularExcecoesDoDespacho, chaveValida } from "@/lib/expedicao/excecoes-do-despacho";
import { hrefDoBotaoNovoConsole } from "@/lib/expedicao/menu-expedicao";
import { logger } from "@/lib/logger";
import { COLUNAS_DA_CARGA, STATUS_EMBARCAVEIS, type Carga } from "@/lib/schemas/expedicao";
import { createClient } from "@/lib/supabase/server";

import { ExpedicaoClient, type ProgressoDaCarga } from "./_client";

export const dynamic = "force-dynamic";

/**
 * A EXPEDIÇÃO — a fila de cargas do transporte próprio (ATT.txt Fase 3).
 *
 * Montar a próxima carga é uma TELA, não uma coluna ao lado da fila:
 * `/app/expedicao/nova`. Aqui só entra o que a operação precisa ver de
 * relance — o que está na rua, o que está na doca e o que já fechou.
 */
export default async function ExpedicaoPage({ searchParams }: { searchParams: Promise<{ excecao?: string }> }) {
  const { excecao: excecaoParam } = await searchParams;
  const excecao = chaveValida(excecaoParam) ? excecaoParam : undefined;
  const user = await requireAuth();
  const t = (texto: string) => traduzir(texto, user.idioma);
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");

  // Entregador não monta carga nem vê histórico: só o que está na rua.
  const motorista = activeOrg.motorista === true;
  const podeCriar =
    !motorista && (user.is_platform_admin || ROLE_RANK[activeOrg.role] >= ROLE_RANK.agent);
  // PR-F: o botão "Novo console" aponta para a mesma URL resolvida do item de
  // menu (flag + allowlist + EXPEDICAO_CONSOLE_EMBER_URL válida). Sem a
  // condição completa o valor é `null` e nada é renderizado; a tela antiga
  // continua normal, sem redirect.
  const novoConsoleHref = hrefDoBotaoNovoConsole(activeOrg.orgId);

  const supabase = await createClient();
  const [
    { data: cargasComItens, error: erroCargas },
    { data: fila, error: erroFila },
    { data: filaResumoRpc, error: erroResumo },
    { count: avisosNaFila, error: erroAvisos },
  ] = await Promise.all([
      // OS CAMPOS DAS PARADAS VÊM PELA FK, NÃO POR `.in(id, todos)`.
      //
      // Medido em produção (07/12/2026): a lista montava uma URL só com todos
      // os `order_id` da org (~200) e outra com todos os `destination_id`
      // (~300); o Kong respondia 414 URI Too Long e a tela não renderizava.
      // O embed usa a FK (`shipment_orders.order_id` → commercial_orders,
      // `destination_id` → shipment_destinations) e não cresce com o tamanho
      // da organização. Sem migration, sem teto.
      supabase
        .from("shipments")
        .select(
          `${COLUNAS_DA_CARGA}, rota_em, ` +
            "shipment_orders!shipment_id(" +
            "shipment_id, order_id, status, sequencia, veiculo_id, motorista_id, separado_em, destination_id, " +
            "commercial_orders!shipment_orders_order_id_fkey(id, contact_id, cliente_documento, endereco_entrega), " +
            "shipment_destinations!destination_id(id, latitude, longitude)" +
            ")",
        )
        .eq("organization_id", activeOrg.orgId)
        // O filtro do embed mantém o mesmo guard de tenant da consulta antiga,
        // sem transformar a junção em `!inner` (carga sem itens continua lista).
        .eq("shipment_orders.organization_id", activeOrg.orgId)
        .order("created_at", { ascending: false })
        .limit(200),
      // Compatibilidade e prévia: a lista de pedidos (com cliente, cidade e
      // busca) vive em `/nova`. A CONTAGEM da faixa não sai daqui — um array
      // paginado mentia (200 × 482).
      supabase
        .from("commercial_orders")
        .select("id, total_cents")
        .eq("organization_id", activeOrg.orgId)
        .in("status", [...STATUS_EMBARCAVEIS])
        .limit(200),
      // 0360 — contagem e soma no banco, sem teto de página. Invoker: a RLS da
      // sessão continua valendo para as três tabelas que a consulta lê.
      supabase.rpc("fn_expedicao_fila", { p_org: activeOrg.orgId }),
      // migration 0299 — o aviso "saiu para entrega" só sai pelo número de
      // expedição. Com ele fora do ar, o aviso fica na fila; a tela precisa dizer
      // isso, senão o despachante acha que o cliente foi avisado quando não foi.
      supabase
        .from("shipment_notices")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", activeOrg.orgId)
        .in("status", ["pendente", "enviando"]),
    ]);

  // ERRO ≠ VAZIO (D1-05): qualquer uma das quatro consultas pode falhar e
  // devolver `data` nulo. Sem propagar o erro, a tela caía no estado vazio e
  // afirmava "Nenhuma carga ainda" quando a verdade era falha de leitura.
  // O log leva só etapa/código/mensagem curta (sem PII ou segredo); a tela
  // recebe o sinal booleano e o código seguro, nunca a mensagem crua do banco.
  const consultasDaTela = [
    ["cargas", erroCargas],
    ["fila", erroFila],
    ["resumo_da_fila", erroResumo],
    ["avisos_na_fila", erroAvisos],
  ] as const;
  const falhasDaTela = consultasDaTela.filter(([, erro]) => erro != null);
  for (const [etapa, erro] of falhasDaTela) {
    logger.error("expedicao: falha ao carregar dados da tela", {
      organization_id: activeOrg.orgId,
      etapa,
      codigo: erro?.code ?? null,
      erro: (erro?.message ?? "").slice(0, 300),
    });
  }
  const erroInicial = falhasDaTela.length > 0;
  const codigosDeErro: string[] = [];
  for (const [, erro] of falhasDaTela) {
    const codigo = erro?.code;
    if (codigo && !codigosDeErro.includes(codigo)) codigosDeErro.push(codigo);
  }
  const causaSegura = codigosDeErro.length > 0 ? codigosDeErro.join(", ") : undefined;

  type ItemDaCargaEmbutido = {
    shipment_id: string;
    order_id: string;
    status: string;
    sequencia: number;
    veiculo_id: string | null;
    motorista_id: string | null;
    separado_em?: string | null;
    destination_id?: string | null;
    commercial_orders?: {
      id: string;
      contact_id: string | null;
      cliente_documento: string | null;
      endereco_entrega: string | null;
    } | null;
    shipment_destinations?: { id: string; latitude: number | null; longitude: number | null } | null;
  };
  type CargaComItens = Record<string, unknown> & { shipment_orders?: ItemDaCargaEmbutido[] };

  const cargasBrutas = (cargasComItens ?? []) as unknown as CargaComItens[];
  // O embed é só para montar o andamento/cidade; a lista não leva os pedidos
  // (nem contact_id/endereço) para o cliente.
  const cargas = cargasBrutas.map(({ shipment_orders: _itens, ...carga }) => carga);
  const itens = cargasBrutas.flatMap((c) => c.shipment_orders ?? []).map((i) => ({
    shipment_id: i.shipment_id,
    order_id: i.order_id,
    status: i.status,
    sequencia: i.sequencia,
    veiculo_id: i.veiculo_id,
    motorista_id: i.motorista_id,
    separado_em: i.separado_em ?? null,
    destination_id: i.destination_id ?? null,
  }));

  /**
   * O ANDAMENTO DE CADA CARGA.
   *
   * A lista de cargas não carrega os itens, e sem isto toda linha dizia só
   * "Em rota" — o mesmo rótulo para a carga com uma parada entregue e para a
   * que não saiu da primeira. O servidor resolve numa consulta só; o cliente
   * usa para a barra de progresso e para o indicador "Paradas a entregar".
   */

  /**
   * PARA ONDE CADA CARGA VAI — os nomes das cidades, na ordem da rota.
   *
   * A linha da carga dizia placa, status e "3/7 paradas", mas não dizia se
   * aquela carga é a de Canoinhas ou a de Mafra — a primeira coisa que o
   * despachante pergunta. A cidade sai do MESMO resolvedor do romaneio
   * (`cidadeDaEntrega`): endereço do pedido primeiro, cadastro depois. Duas
   * consultas para todas as cargas, não duas por carga.
   */
  // Os pedidos já vieram embutidos na consulta de itens (FK), sem `.in(id)`.
  const pedidosDasCargas = cargasBrutas
    .flatMap((c) => (c.shipment_orders ?? []).map((i) => i.commercial_orders))
    .filter((p): p is NonNullable<ItemDaCargaEmbutido["commercial_orders"]> => p != null);
  const contatosDasCargas = await carregarContatosDaEntrega(
    supabase,
    activeOrg.orgId,
    pedidosDasCargas as unknown as Parameters<typeof carregarContatosDaEntrega>[2],
  );
  const pedidoPorId = new Map(
    pedidosDasCargas.map((p) => [p.id, p]),
  );

  /**
   * QUEM LEVA CADA CARGA — veículo e motorista DA DISTRIBUIÇÃO (migration 0307).
   *
   * `shipments.placa`/`motorista_nome` são o veículo legado da carga: depois da
   * distribuição por veículo, a pergunta "quais cargas saem com o ABC1D23?" não
   * se responde mais por eles. A atribuição mora nos pedidos, então a lista de
   * filtros sai daí — e continua funcionando para a carga antiga, sem ids.
   */
  const idsDeVeiculo = [...new Set(itens.map((i) => i.veiculo_id).filter((v): v is string => v != null))];
  const idsDeMotorista = [...new Set(itens.map((i) => i.motorista_id).filter((v): v is string => v != null))];
  const [{ data: veiculosDaFrota }, { data: motoristasDaFrota }] = await Promise.all([
    idsDeVeiculo.length
      ? supabase
          .from("fleet_vehicles")
          .select("id, placa")
          .eq("organization_id", activeOrg.orgId)
          .in("id", idsDeVeiculo)
      : Promise.resolve({ data: [] as { id: string; placa: string }[] }),
    idsDeMotorista.length
      ? supabase
          .from("fleet_drivers")
          .select("id, nome")
          .eq("organization_id", activeOrg.orgId)
          .in("id", idsDeMotorista)
      : Promise.resolve({ data: [] as { id: string; nome: string }[] }),
  ]);
  const placaPorId = new Map(
    ((veiculosDaFrota ?? []) as unknown as { id: string; placa: string }[]).map((v) => [v.id, v.placa]),
  );
  const nomePorId = new Map(
    ((motoristasDaFrota ?? []) as unknown as { id: string; nome: string }[]).map((m) => [m.id, m.nome]),
  );

  /**
   * QUANTAS PARADAS DA CARGA AINDA NÃO TÊM PINO (P0-2).
   *
   * O painel de despacho mostrava só o total da família "sem localização".
   * Para o operador decidir em qual carga apertar "Resolver" primeiro, a linha
   * precisa do número por carga. A coordenada mora no DESTINO (0308), não no
   * contato; carga anterior à migration fica sem contagem em vez de acusar
   * falso positivo.
   */
  // O destino também veio embutido (FK `destination_id`), sem `.in(id)`.
  const destinosDasCargas = cargasBrutas
    .flatMap((c) => (c.shipment_orders ?? []).map((i) => i.shipment_destinations))
    .filter((d): d is NonNullable<ItemDaCargaEmbutido["shipment_destinations"]> => d != null);
  const destinoPorId = new Map(destinosDasCargas.map((d) => [d.id, d]));

  const progresso: Record<string, ProgressoDaCarga> = {};
  // P1-3: os filtros de veículo e motorista sumiam quando a atribuição vivia
  // só no campo legado da carga (o caso medido: 69 itens, 0 veiculo_id).
  // A faixa e os cartões mostram `placa`/`motorista_nome`; os filtros tinham
  // que enxergar OS MESMOS valores, senão a tela oferecia 2 dos 4 filtros.
  for (const carga of (cargas ?? []) as unknown as {
    id: string;
    placa: string | null;
    motorista_nome: string | null;
  }[]) {
    const p = (progresso[carga.id] ??= {
      total: 0,
      entregues: 0,
      devolvidos: 0,
      cidades: [],
      semCidade: 0,
      veiculos: [],
      motoristas: [],
    });
    if (carga.placa?.trim()) p.veiculos.push(carga.placa.trim());
    if (carga.motorista_nome?.trim()) p.motoristas.push(carga.motorista_nome.trim());
  }
  for (const item of itens) {
    const p = (progresso[item.shipment_id] ??= {
      total: 0,
      entregues: 0,
      devolvidos: 0,
      cidades: [],
      semCidade: 0,
      veiculos: [],
      motoristas: [],
    });
    p.total += 1;
    if (item.status === "entregue") p.entregues += 1;
    else if (item.status === "devolvido") p.devolvidos += 1;
    const placa = item.veiculo_id ? placaPorId.get(item.veiculo_id) : undefined;
    if (placa && !p.veiculos.includes(placa)) p.veiculos.push(placa);
    const nome = item.motorista_id ? nomePorId.get(item.motorista_id) : undefined;
    if (nome && !p.motoristas.includes(nome)) p.motoristas.push(nome);
  }
  const semCoordenadaPorCarga = new Map<string, Set<string>>();
  for (const item of itens) {
    if (!item.destination_id) continue;
    const destino = destinoPorId.get(item.destination_id);
    if (destino?.latitude != null && destino.longitude != null) continue;
    const chaves = semCoordenadaPorCarga.get(item.shipment_id) ?? new Set<string>();
    chaves.add(item.destination_id);
    semCoordenadaPorCarga.set(item.shipment_id, chaves);
  }
  for (const [shipmentId, p] of Object.entries(progresso)) {
    p.semCoordenada = semCoordenadaPorCarga.get(shipmentId)?.size ?? 0;
    const daCarga = cidadesDaCarga(
      itens.filter((i) => i.shipment_id === shipmentId),
      pedidoPorId,
      contatosDasCargas,
    );
    p.cidades = daCarga.cidades;
    p.semCidade = daCarga.semCidade;
  }

  const enderecosPorPedido = new Map<string, string | null>(
    ((pedidosDasCargas ?? []) as unknown as { id: string; endereco_entrega: string | null }[]).map(
      (pedido) => [pedido.id, pedido.endereco_entrega],
    ),
  );
  const excecoes = calcularExcecoesDoDespacho({
    cargas: (cargas ?? []) as unknown as Parameters<typeof calcularExcecoesDoDespacho>[0]["cargas"],
    itens,
    enderecosPorPedido,
    semCoordenadaPorCarga: new Map(
      [...semCoordenadaPorCarga].map(([shipmentId, chaves]) => [shipmentId, chaves.size]),
    ),
  });

  const pedidosNaFila = (fila ?? []) as { id: string; total_cents: number | null }[];

  /**
   * O AGREGADO DA FILA (0360). O PostgREST devolve `bigint` como número ou
   * string conforme o driver; normalizar aqui evita `"482"` virar concatenação
   * no valor. `undefined` quando a RPC falha — nesse caso o array (limitado)
   * continua sendo a fonte, como antes.
   */
  const linhaDoResumo = (filaResumoRpc as { pedidos: number; valor_cents: number }[] | null)?.[0];
  const filaResumo = linhaDoResumo
    ? {
        pedidos: Number(linhaDoResumo.pedidos) || 0,
        valorCents: Number(linhaDoResumo.valor_cents) || 0,
      }
    : undefined;

  /**
   * A faixa de situação é UMA PARTIÇÃO feita aqui, na origem, com os mesmos
   * dados que alimentam a lista. Antes cada célula contava por conta própria no
   * cliente — um pedido elegível que já estava numa carga aparecia em duas
   * células, e "Concluídas" exibia paradas de carga em rota (auditoria 71/72).
   */
  const situacao = calcularSituacaoDaExpedicao({
    cargas: (cargas ?? []) as unknown as { id: string; status: string }[],
    itens,
    pedidosElegiveis: pedidosNaFila,
    filaResumo,
  });

  return (
    <ExpedicaoClient
      inicial={((cargas ?? []) as unknown as Carga[]).filter(
        // O entregador escolhe entre as cargas LIBERADAS: a que está montada
        // (pronta para sair) e a que já está na rua. Antes só `em_rota`
        // aparecia — carga recém-liberada ficava invisível para quem ia
        // dirigi-la, e o botão "Iniciar rota" da cabine nunca era alcançado.
        (c) => !motorista || c.status === "em_rota" || c.status === "montando",
      )}
      situacao={situacao}
      excecoes={excecoes}
      excecao={excecao}
      progresso={progresso}
      podeCriar={podeCriar}
      motorista={motorista}
      novoConsoleHref={novoConsoleHref}
      avisosNaFila={avisosNaFila ?? 0}
      erroInicial={erroInicial}
      causaSegura={causaSegura}
      textos={{
        titulo: motorista ? t("Minhas entregas") : t("Expedição"),
        subtitulo: motorista
          ? t("Escolha a carga liberada e toque para abrir a rota.")
          : t("Cargas do transporte próprio e pedidos aguardando embarque."),
        nova: t("Nova carga"),
        cargas: t("Cargas"),
        vazias: t("Nenhuma carga ainda"),
        embarcaveis: t("Aguardando embarque"),
        verRomaneio: t("Romaneio (PDF)"),
        frota: t("Frota"),
        novoConsole: t("Novo console"),
      }}
    />
  );
}
