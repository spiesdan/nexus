/**
 * FIXTURES DA PRÉVIA F1 — formato EXATO do contrato B1 (mapa agregado +
 * linha do tempo), 100% sintéticas. Enquanto o PR #1371 (Backend) não está na
 * main, a prévia consome este acervo; quando o endpoint existir, a mesma tela
 * troca a fonte sem mudar campo nenhum.
 *
 * Números: 4 cargas nucleares (2 em rota com última posição, 1 em rota sem
 * posição, 1 em montagem) + 246 cargas na massa (`?conjunto=250`) para medir
 * total real e página 2. O ponteiro de publicação é `null` em todas: é o que
 * o contrato manda na F1 (colunas nascem na F3) — a UI rotula "não registrado".
 */
import type {
  CargaDoMapa,
  CoberturaTimeline,
  EventoTimeline,
  ExcecaoDaCarga,
  ParadaDoMapa,
  PedidoDaParadaDoMapa,
  RespostaTimeline,
  RotaDoMapa,
  StatusDoItem,
  UltimaPosicao,
} from "./contrato";
import { estadoDoPinoDaParada, statusDaParada } from "./contrato";

import rotaOsrm from "./fixtures/rota-osrm.json";

const GEOMETRIA_OSRM = (rotaOsrm as { geometria: number[][] }).geometria;
const DISTANCIA_OSRM_M = (rotaOsrm as { distanciaM: number }).distanciaM;
const DURACAO_OSRM_S = (rotaOsrm as { duracaoS: number }).duracaoS;

const LIMITACOES_TIMELINE = [
  "Eventos de itens removidos sem shipment_id no metadata podem não aparecer na timeline.",
  "event_log sem organization_id (ex.: cron) não aparece pela RLS de event_log.",
];

export interface PedidoFixture {
  numero: number;
  status: StatusDoItem;
  total_cents: number;
  separado_em?: string | null;
  entregue_em?: string | null;
}

export interface ParadaFixture {
  sequencia: number;
  cliente: string;
  endereco: string;
  cidade: string;
  uf: string;
  lat: number | null;
  lng: number | null;
  pedidos: PedidoFixture[];
  geo_status?: string;
  campos_faltando?: string[];
  geo_motivo?: string | null;
  motivo?: string | null;
  entregue_em?: string | null;
  geo_fonte?: string | null;
  geo_precisao_m?: number | null;
}

function montarPedidos(cargaId: string, paradaSeq: number, lista: PedidoFixture[]): PedidoDaParadaDoMapa[] {
  return lista.map((p, i) => ({
    order_id: `pedido-${cargaId.slice(-3)}-${paradaSeq}-${i + 1}`,
    numero: p.numero,
    status: p.status,
    total_cents: p.total_cents,
    separado_em: p.separado_em ?? null,
  }));
}

function montarParada(cargaId: string, p: ParadaFixture): ParadaDoMapa {
  const pedidos = montarPedidos(cargaId, p.sequencia, p.pedidos);
  const status = statusDaParada(pedidos.map((x) => x.status));
  const entregue = p.pedidos.find((x) => x.entregue_em)?.entregue_em ?? p.entregue_em ?? null;
  return {
    chave: `${cargaId}::${p.cliente}::${p.endereco}`,
    destination_id: `dest-${cargaId.slice(-3)}-${p.sequencia}`,
    shipment_order_ids: pedidos.map((x) => x.order_id),
    sequencia: p.sequencia,
    veiculo_id: null,
    motorista_id: null,
    sequencia_veiculo: null,
    cliente_nome: p.cliente,
    endereco: p.endereco,
    cidade: p.cidade,
    uf: p.uf,
    latitude: p.lat,
    longitude: p.lng,
    geo_status: p.geo_status ?? (p.lat != null && p.lng != null ? "ok" : "pendente"),
    geo_fonte: p.geo_fonte ?? (p.lat != null && p.lng != null ? "geocodificacao:endereco" : null),
    geo_precisao_m: p.geo_precisao_m ?? (p.lat != null && p.lng != null ? 18 : null),
    campos_faltando: p.campos_faltando ?? (p.lat != null && p.lng != null ? [] : ["numero", "latitude", "longitude"]),
    geo_motivo:
      p.geo_motivo ??
      (p.lat != null && p.lng != null
        ? null
        : "Endereço sem número confirmado; sem coordenada confiável."),
    status,
    entregue_em: status === "entregue" ? entregue : null,
    motivo: p.motivo ?? (status === "devolvido" ? "Cliente ausente" : null),
    entrada: null,
    google_check_status: "confirmado",
    google_check_bloqueio: false,
    pedidos,
  };
}

function contagensDe(paradas: ParadaDoMapa[]) {
  const pedidos = paradas.flatMap((p) => p.pedidos);
  const entregues = paradas.filter((p) => p.status === "entregue").length;
  const devolvidas = paradas.filter((p) => p.status === "devolvido").length;
  return {
    paradas: paradas.length,
    pedidos: pedidos.length,
    separadas: pedidos.filter((p) => p.separado_em !== null).length,
    pendentes: pedidos.filter((p) => p.status !== "entregue" && p.status !== "devolvido").length,
    entregues,
    devolvidas,
    com_comprovante: entregues,
    google_checks_bloqueados: 0,
  };
}

function gateDe(paradas: ParadaDoMapa[]) {
  return {
    gate: {
      liberado: true,
      total: paradas.length,
      confirmados: paradas.length,
      sem_ficha_google: 0,
      divergentes: 0,
      erros: 0,
      pendentes: 0,
      bloqueios: [],
    },
  };
}

function rota(
  parcial: Partial<RotaDoMapa> & { geometria: number[][] | null; versao: number },
): RotaDoMapa {
  return {
    veiculo_id: null,
    placa: null,
    motorista_nome: null,
    distancia_m: null,
    duracao_s: null,
    publicada: null,
    origem: "rota_geojson",
    ...parcial,
  };
}

function cargaDe(params: {
  id: string;
  numero: number;
  status: "em_rota" | "montando";
  placa: string | null;
  veiculo_tipo: string | null;
  motorista_nome: string | null;
  created_at: string;
  updated_at?: string;
  started_at?: string | null;
  rota_versao?: number;
  rota_versao_confirmada?: number | null;
  rota_confirmada_em?: string | null;
  ultima_posicao?: UltimaPosicao | null;
  rotas?: RotaDoMapa[];
  paradas: ParadaFixture[];
  excecoes?: ExcecaoDaCarga[];
}): CargaDoMapa {
  const paradas = params.paradas.map((p) => montarParada(params.id, p));
  return {
    id: params.id,
    numero: params.numero,
    status: params.status,
    placa: params.placa,
    veiculo_tipo: params.veiculo_tipo,
    motorista_nome: params.motorista_nome,
    created_at: params.created_at,
    updated_at: params.updated_at ?? params.created_at,
    started_at: params.started_at ?? null,
    finished_at: null,
    rota_versao: params.rota_versao ?? 1,
    // F1: o ponteiro de publicação nasce na F3 (0397). `null` = não registrado.
    rota_versao_publicada: null,
    rota_publicada_em: null,
    rota_versao_confirmada: params.rota_versao_confirmada ?? null,
    rota_confirmada_em: params.rota_confirmada_em ?? null,
    ultima_posicao: params.ultima_posicao ?? null,
    rotas: params.rotas ?? [],
    paradas,
    google_checks: gateDe(paradas),
    contagens: contagensDe(paradas),
    excecoes: params.excecoes ?? [],
  };
}

const ID_CARGA_101 = "c1010000-0000-4000-8000-000000000101";
const ID_CARGA_102 = "c1020000-0000-4000-8000-000000000102";
const ID_CARGA_103 = "c1030000-0000-4000-8000-000000000103";
const ID_CARGA_104 = "c1040000-0000-4000-8000-000000000104";

/** Cargas nucleares (F1.2/F1.3/F1.5): 2 com posição, 1 sem posição, 1 na doca. */
export function cargasNucleares(agoraMs: number): CargaDoMapa[] {
  const pos101: UltimaPosicao = {
    latitude: -26.3,
    longitude: -50.3,
    precisao_m: 12.5,
    em: new Date(agoraMs - 45_000).toISOString(),
  };
  // Carga 102: última posição há 30 min (> limite de 15 min do contrato) —
  // exercita o estado "Sem sinal há 30 min" com hora, sem confundir com a
  // carga 103, que nunca recebeu posição.
  const pos102: UltimaPosicao = {
    latitude: -26.104,
    longitude: -50.342,
    precisao_m: 18,
    em: new Date(agoraMs - 30 * 60_000 - 5_000).toISOString(),
  };

  const c101 = cargaDe({
    id: ID_CARGA_101,
    numero: 101,
    status: "em_rota",
    placa: "ABC1D23",
    veiculo_tipo: "Van",
    motorista_nome: "Ana Ferreira",
    created_at: "2026-12-26T09:00:00.000Z",
    updated_at: "2026-12-26T10:05:00.000Z",
    started_at: "2026-12-26T10:02:00.000Z",
    rota_versao: 3,
    rota_versao_confirmada: 3,
    rota_confirmada_em: "2026-12-26T10:05:00.000Z",
    ultima_posicao: pos101,
    rotas: [
      rota({
        geometria: GEOMETRIA_OSRM,
        distancia_m: DISTANCIA_OSRM_M,
        duracao_s: DURACAO_OSRM_S,
        versao: 3,
        placa: "ABC1D23",
        motorista_nome: "Ana Ferreira",
      }),
    ],
    paradas: [
      {
        sequencia: 1,
        cliente: "Mercado Bom Dia",
        endereco: "Rua Coronel Albuquerque, 120",
        cidade: "Canoinhas",
        uf: "SC",
        lat: -26.17,
        lng: -50.385,
        pedidos: [
          {
            numero: 1041,
            status: "entregue",
            total_cents: 32900,
            separado_em: "2026-12-26T09:15:00.000Z",
            entregue_em: "2026-12-26T11:40:00.000Z",
          },
        ],
      },
      {
        sequencia: 2,
        cliente: "Padaria Trigo Dourado",
        endereco: "Avenida dos Imigrantes, 45",
        cidade: "Canoinhas",
        uf: "SC",
        lat: -26.1755,
        lng: -50.399,
        pedidos: [
          {
            numero: 1042,
            status: "em_atendimento",
            total_cents: 14500,
            separado_em: "2026-12-26T09:16:00.000Z",
          },
        ],
      },
      {
        sequencia: 3,
        cliente: "Farmácia Vida Plena",
        endereco: "Rua Vidal Ramos, 890",
        cidade: "Canoinhas",
        uf: "SC",
        lat: -26.183,
        lng: -50.381,
        pedidos: [
          {
            numero: 1043,
            status: "em_rota",
            total_cents: 8700,
            separado_em: "2026-12-26T09:17:00.000Z",
          },
          {
            numero: 1051,
            status: "em_rota",
            total_cents: 21300,
            separado_em: "2026-12-26T09:18:00.000Z",
          },
        ],
      },
      {
        sequencia: 4,
        cliente: "Lojas Horizonte",
        endereco: "Rua Barão do Rio Branco, 233",
        cidade: "Canoinhas",
        uf: "SC",
        lat: -26.188,
        lng: -50.4,
        pedidos: [
          {
            numero: 1044,
            status: "na_carga",
            total_cents: 76200,
            separado_em: "2026-12-26T09:20:00.000Z",
          },
        ],
      },
    ],
  });

  const c102 = cargaDe({
    id: ID_CARGA_102,
    numero: 102,
    status: "em_rota",
    placa: "XYZ9K88",
    veiculo_tipo: "Furgão",
    motorista_nome: "Bruno Alves",
    created_at: "2026-12-26T09:20:00.000Z",
    updated_at: "2026-12-26T10:12:00.000Z",
    started_at: "2026-12-26T10:10:00.000Z",
    rota_versao: 2,
    rota_versao_confirmada: 2,
    rota_confirmada_em: "2026-12-26T10:12:00.000Z",
    ultima_posicao: pos102,
    rotas: [
      rota({
        geometria: [
          [-50.32, -26.11],
          [-50.325, -26.115],
          [-50.34, -26.15],
          [-50.405, -26.185],
        ],
        distancia_m: 22400,
        duracao_s: 1900,
        versao: 2,
        placa: "XYZ9K88",
        motorista_nome: "Bruno Alves",
      }),
    ],
    excecoes: [
      { chave: "precisa_atencao", rotulo: "Precisa de atenção", urgente: true },
      { chave: "sem_localizacao", rotulo: "Sem localização", urgente: true },
    ],
    paradas: [
      {
        sequencia: 1,
        cliente: "Mercado Central",
        endereco: "Rua Felipe Schmidt, 210",
        cidade: "Três Barras",
        uf: "SC",
        lat: -26.11,
        lng: -50.32,
        pedidos: [
          {
            numero: 2011,
            status: "em_rota",
            total_cents: 48200,
            separado_em: "2026-12-26T09:35:00.000Z",
          },
        ],
      },
      {
        sequencia: 2,
        cliente: "Farmácia São José",
        endereco: "Avenida Getúlio Vargas, 88",
        cidade: "Três Barras",
        uf: "SC",
        lat: -26.115,
        lng: -50.325,
        pedidos: [
          {
            numero: 2012,
            status: "entregue",
            total_cents: 21900,
            separado_em: "2026-12-26T09:36:00.000Z",
            entregue_em: "2026-12-26T11:50:00.000Z",
          },
        ],
      },
      {
        sequencia: 3,
        cliente: "Posto Serra Azul",
        endereco: "Rodovia BR-280, s/n",
        cidade: "Canoinhas",
        uf: "SC",
        lat: null,
        lng: null,
        geo_status: "pendente",
        campos_faltando: ["numero", "latitude", "longitude"],
        geo_motivo: "Endereço sem número confirmado; o pino fica fora do mapa até a entrada ser validada.",
        pedidos: [
          {
            numero: 2013,
            status: "na_carga",
            total_cents: 61200,
            separado_em: "2026-12-26T09:37:00.000Z",
          },
        ],
      },
      {
        sequencia: 4,
        cliente: "Ótica Foco Certo",
        endereco: "Rua Sete de Setembro, 505",
        cidade: "Canoinhas",
        uf: "SC",
        lat: -26.185,
        lng: -50.405,
        pedidos: [
          {
            numero: 2014,
            status: "devolvido",
            total_cents: 45600,
            separado_em: "2026-12-26T09:38:00.000Z",
          },
        ],
        motivo: "Cliente ausente",
      },
    ],
  });

  const c103 = cargaDe({
    id: ID_CARGA_103,
    numero: 103,
    status: "em_rota",
    placa: "QRS2T34",
    veiculo_tipo: "Van",
    motorista_nome: "Carla Mendes",
    created_at: "2026-12-26T08:30:00.000Z",
    updated_at: "2026-12-26T09:40:00.000Z",
    started_at: "2026-12-26T09:40:00.000Z",
    rota_versao: 1,
    rota_versao_confirmada: null,
    rota_confirmada_em: null,
    ultima_posicao: null,
    rotas: [
      rota({
        geometria: [
          [-50.14, -26.37],
          [-50.3, -26.28],
          [-50.5, -26.2],
        ],
        distancia_m: 38000,
        duracao_s: 2900,
        versao: 1,
        placa: "QRS2T34",
        motorista_nome: "Carla Mendes",
      }),
    ],
    paradas: [
      {
        sequencia: 1,
        cliente: "Casa Rural",
        endereco: "Estrada do Campo, s/n",
        cidade: "Papanduva",
        uf: "SC",
        lat: -26.37,
        lng: -50.14,
        pedidos: [
          {
            numero: 3011,
            status: "em_rota",
            total_cents: 29700,
            separado_em: "2026-12-26T08:50:00.000Z",
          },
        ],
      },
      {
        sequencia: 2,
        cliente: "Armazém Esperança",
        endereco: "Rua Principal, 45",
        cidade: "Bela Vista do Toldo",
        uf: "SC",
        lat: -26.2,
        lng: -50.5,
        pedidos: [
          {
            numero: 3012,
            status: "na_carga",
            total_cents: 34200,
            separado_em: "2026-12-26T08:51:00.000Z",
          },
        ],
      },
    ],
  });

  const c104 = cargaDe({
    id: ID_CARGA_104,
    numero: 104,
    status: "montando",
    placa: "JKL0M12",
    veiculo_tipo: "Caminhão",
    motorista_nome: "Diego Lima",
    created_at: "2026-12-26T12:00:00.000Z",
    updated_at: "2026-12-26T12:10:00.000Z",
    started_at: null,
    rota_versao: 1,
    rota_versao_confirmada: null,
    rota_confirmada_em: null,
    ultima_posicao: null,
    rotas: [],
    excecoes: [{ chave: "prontas_para_sair", rotulo: "Prontas para sair", urgente: false }],
    paradas: [
      {
        sequencia: 1,
        cliente: "Supermercado Bom Preço",
        endereco: "Rua Caetano Costa, 410",
        cidade: "Canoinhas",
        uf: "SC",
        lat: -26.179,
        lng: -50.382,
        pedidos: [
          {
            numero: 4011,
            status: "na_carga",
            total_cents: 53400,
            separado_em: "2026-12-26T12:05:00.000Z",
          },
        ],
      },
      {
        sequencia: 2,
        cliente: "Bazar Casa & Cia",
        endereco: "Rua Felipe Schmidt, 77",
        cidade: "Canoinhas",
        uf: "SC",
        lat: -26.19,
        lng: -50.39,
        pedidos: [{ numero: 4012, status: "na_carga", total_cents: 26400, separado_em: null }],
      },
    ],
  });

  return [c101, c102, c103, c104];
}

const MOTORISTAS_MASSA = [
  "Rafaela Nogueira",
  "Marcos Pereira",
  "Juliana Castro",
  "Tiago Moreira",
  "Patrícia Lemos",
  "Eduardo Ramos",
  "Simone Duarte",
];

function cargaDeMassa(indice: number): CargaDoMapa {
  const numero = 105 + indice;
  const id = `10000000-0000-4000-8000-${String(indice + 1).padStart(12, "0")}`;
  const dia = 20 + (indice % 6);
  const hora = String(7 + (indice % 11)).padStart(2, "0");
  const minuto = String((indice * 7) % 60).padStart(2, "0");
  const created = `2026-12-${String(dia).padStart(2, "0")}T${hora}:${minuto}:00.000Z`;
  const status: "em_rota" | "montando" = indice % 3 === 0 ? "montando" : "em_rota";
  const placa = numero === 150 ? "MNO3P45" : `M${String.fromCharCode(65 + (indice % 26))}${indice % 10}K${String.fromCharCode(65 + (indice % 23))}${(indice * 3) % 10}`;
  const motorista = numero === 150 ? "Rafaela Nogueira" : MOTORISTAS_MASSA[indice % MOTORISTAS_MASSA.length]!;
  const cidades = ["Canoinhas", "Três Barras", "Mafra", "Papanduva"] as const;
  const cidade = cidades[indice % cidades.length]!;
  const latBase = -26.17 + ((indice % 17) - 8) * 0.012;
  const lngBase = -50.39 + ((indice % 13) - 6) * 0.015;
  const paradas: ParadaFixture[] = [
    {
      sequencia: 1,
      cliente: `Cliente Massa ${numero}`,
      endereco: `Rua da Massa, ${100 + (indice % 900)}`,
      cidade,
      uf: "SC",
      lat: Number(latBase.toFixed(5)),
      lng: Number(lngBase.toFixed(5)),
      pedidos: [
        {
          numero: 5000 + numero,
          status: status === "em_rota" ? "em_rota" : "na_carga",
          total_cents: 12000 + ((indice * 137) % 80000),
          separado_em: `${created.slice(0, 10)}T${hora}:${String((Number(minuto) + 5) % 60).padStart(2, "0")}:00.000Z`,
        },
      ],
    },
    {
      sequencia: 2,
      cliente: `Mercadinho Massa ${numero}`,
      endereco: `Avenida da Massa, ${20 + (indice % 400)}`,
      cidade: cidades[(indice + 1) % cidades.length]!,
      uf: "SC",
      lat: Number((latBase + 0.008).toFixed(5)),
      lng: Number((lngBase - 0.006).toFixed(5)),
      pedidos: [{ numero: 6000 + numero, status: "na_carga", total_cents: 9000 + ((indice * 53) % 40000), separado_em: null }],
    },
  ];
  const excecoes: ExcecaoDaCarga[] = [];
  if (indice % 13 === 0) excecoes.push({ chave: "precisa_atencao", rotulo: "Precisa de atenção", urgente: true });
  if (status === "montando" && indice % 11 === 0) {
    excecoes.push({ chave: "prontas_para_sair", rotulo: "Prontas para sair", urgente: false });
  }
  return cargaDe({
    id,
    numero,
    status,
    placa,
    veiculo_tipo: indice % 2 === 0 ? "Van" : "Furgão",
    motorista_nome: motorista,
    created_at: created,
    updated_at: created,
    started_at: status === "em_rota" ? created : null,
    rota_versao: 1 + (indice % 3),
    ultima_posicao: null,
    rotas: [],
    paradas,
    excecoes,
  });
}

export function construirAcervo(conjunto: "padrao" | "massa", agoraMs: number): CargaDoMapa[] {
  const nucleares = cargasNucleares(agoraMs);
  if (conjunto === "padrao") return nucleares;
  const massa = Array.from({ length: 246 }, (_, i) => cargaDeMassa(i));
  return [...nucleares, ...massa];
}

export const IDS_NUCLEARES = {
  comPosicao101: ID_CARGA_101,
  comPosicao102: ID_CARGA_102,
  semPosicao103: ID_CARGA_103,
  emMontagem104: ID_CARGA_104,
};

function evento(
  id: string,
  em: string,
  tipo: string,
  fonte: EventoTimeline["fonte"],
  ator: EventoTimeline["ator"],
  resource: EventoTimeline["resource"],
  detalhes: Record<string, unknown> = {},
): EventoTimeline {
  return { id, em, tipo, fonte, ator, resource, local: null, evidencia: null, detalhes };
}

function coberturaDe(createdAt: string, eventos: EventoTimeline[], primeiroAudit: string | null): CoberturaTimeline {
  const lacunaInicial =
    primeiroAudit && Date.parse(primeiroAudit) <= Date.parse(createdAt) + 5_000
      ? { de: null, ate: null, motivo: null }
      : {
          de: createdAt,
          ate: primeiroAudit,
          motivo: "sem_evento_registrado_no_periodo",
        };
  return {
    origens: ["auditoria", "event_log", "estado"],
    auditoria_disponivel: true,
    primeiro_evento_em: primeiroAudit,
    lacuna_inicial: lacunaInicial,
    limitacoes: LIMITACOES_TIMELINE,
    truncada: false,
  };
}

function ordenarEventos(eventos: EventoTimeline[], ordem: "asc" | "desc" = "asc"): EventoTimeline[] {
  const direcao = ordem === "desc" ? -1 : 1;
  return [...eventos].sort((a, b) => {
    const diff = Date.parse(a.em) - Date.parse(b.em);
    if (diff !== 0) return diff * direcao;
    return a.id.localeCompare(b.id) * direcao;
  });
}

/**
 * Timeline no formato B1-2. Carga 101 tem auditoria + event_log + estado e uma
 * lacuna inicial real; carga 103 NÃO tem evento algum — a UI mostra a lacuna,
 * nunca inventa passado. Cargas sem auditoria usam só marcos de estado.
 */
export function montarTimelineDaCarga(carga: CargaDoMapa, ordem: "asc" | "desc" = "asc"): RespostaTimeline {
  let eventos: EventoTimeline[] = [];
  let primeiroAudit: string | null = null;

  if (carga.numero === 101) {
    const operadora = { user_id: "user-marina", nome: "Marina Lopes" };
    primeiroAudit = "2026-12-26T09:00:30.000Z";
    eventos = [
      evento("audit:a101-created", primeiroAudit, "shipment.created", "auditoria", operadora, { tipo: "shipments", id: carga.id }, { status: "montando", numero: 101 }),
      evento("audit:a101-sep", "2026-12-26T09:21:00.000Z", "shipment_order.separado", "auditoria", operadora, { tipo: "shipment_orders", id: "pedido-101-1-1" }, { order_id: "pedido-101-1-1", quantidade: 1 }),
      evento("audit:a101-ini", "2026-12-26T10:02:00.000Z", "shipment.rota.iniciada", "auditoria", operadora, { tipo: "shipments", id: carga.id }, { versao: 3, status: "em_rota" }),
      evento("event:geo101", "2026-12-26T10:20:00.000Z", "geocodificacao_solicitada", "event_log", { user_id: null, nome: null }, { tipo: "shipment_destinations", id: "dest-101-3" }, { destination_id: "dest-101-3" }),
      evento("estado:rota-confirmada:101", "2026-12-26T10:05:00.000Z", "rota_confirmada_pelo_motorista", "estado", { user_id: null, nome: null }, { tipo: "shipments", id: carga.id }, { versao: 3 }),
      evento("estado:pedido_entregue:101-1", "2026-12-26T11:40:00.000Z", "pedido_entregue", "estado", { user_id: null, nome: null }, { tipo: "shipment_orders", id: "pedido-101-1-1" }, { order_id: "pedido-101-1-1", latitude: -26.17, longitude: -50.385 }),
      evento("estado:comprovante:101-1", "2026-12-26T11:40:30.000Z", "comprovante", "estado", { user_id: "driver-ana", nome: null }, { tipo: "shipment_proofs", id: "proof-101-1" }, { order_id: "pedido-101-1-1" }),
    ];
  } else if (carga.numero === 102) {
    const operadora = { user_id: "user-marina", nome: "Marina Lopes" };
    primeiroAudit = "2026-12-26T09:20:20.000Z";
    eventos = [
      evento("audit:a102-created", primeiroAudit, "shipment.created", "auditoria", operadora, { tipo: "shipments", id: carga.id }, { status: "montando", numero: 102 }),
      evento("audit:a102-ini", "2026-12-26T10:10:00.000Z", "shipment.rota.iniciada", "auditoria", operadora, { tipo: "shipments", id: carga.id }, { versao: 2, status: "em_rota" }),
      evento("audit:a102-entregue", "2026-12-26T11:50:00.000Z", "shipment_order.status", "auditoria", operadora, { tipo: "shipment_orders", id: "pedido-102-2-1" }, { status_antes: "em_rota", status_depois: "entregue", order_id: "pedido-102-2-1" }),
      evento("audit:a102-dev", "2026-12-26T12:05:00.000Z", "shipment_order.status", "auditoria", operadora, { tipo: "shipment_orders", id: "pedido-102-4-1" }, { status_antes: "em_rota", status_depois: "devolvido", motivo: "Cliente ausente", order_id: "pedido-102-4-1" }),
    ];
  } else if (carga.numero === 103) {
    eventos = [];
    primeiroAudit = null;
  } else {
    // Demais cargas: só marcos de estado (não há auditoria no fixture), com
    // lacuna inicial explícita de criação até o primeiro marco.
    if (carga.created_at) {
      eventos.push(evento(`estado:carga_criada:${carga.id}`, carga.created_at, "carga_criada", "estado", { user_id: null, nome: null }, { tipo: "shipments", id: carga.id }, { numero: carga.numero }));
    }
    if (carga.started_at) {
      eventos.push(evento(`estado:rota_iniciada:${carga.id}`, carga.started_at, "rota_iniciada", "estado", { user_id: null, nome: null }, { tipo: "shipments", id: carga.id }, { versao: carga.rota_versao }));
    }
    if (carga.rota_confirmada_em) {
      eventos.push(evento(`estado:rota_confirmada:${carga.id}`, carga.rota_confirmada_em, "rota_confirmada_pelo_motorista", "estado", { user_id: null, nome: null }, { tipo: "shipments", id: carga.id }, { versao: carga.rota_versao_confirmada }));
    }
    for (const parada of carga.paradas) {
      for (const pedido of parada.pedidos) {
        if (pedido.separado_em && carga.status !== "em_rota") {
          eventos.push(evento(`estado:pedido_separado:${pedido.order_id}`, pedido.separado_em, "pedido_separado", "estado", { user_id: null, nome: null }, { tipo: "shipment_orders", id: pedido.order_id }, { order_id: pedido.order_id }));
        }
        if (pedido.status === "entregue" && parada.entregue_em) {
          const detalhes: Record<string, unknown> = { order_id: pedido.order_id };
          if (parada.latitude != null && parada.longitude != null) {
            detalhes.latitude = parada.latitude;
            detalhes.longitude = parada.longitude;
          }
          eventos.push(evento(`estado:pedido_entregue:${pedido.order_id}`, parada.entregue_em, "pedido_entregue", "estado", { user_id: null, nome: null }, { tipo: "shipment_orders", id: pedido.order_id }, detalhes));
        }
      }
    }
  }

  const ordenados = ordenarEventos(eventos, ordem);
  const cobertura = coberturaDe(carga.created_at, ordenados, primeiroAudit);
  const lacunas = cobertura.lacuna_inicial.motivo
    ? [cobertura.lacuna_inicial]
    : carga.numero === 103
      ? [{ de: carga.created_at, ate: null, motivo: "sem_evento_registrado_no_periodo" }]
      : [];
  if (carga.numero === 103) {
    cobertura.lacuna_inicial = { de: carga.created_at, ate: null, motivo: "sem_evento_registrado_no_periodo" };
  }
  return {
    shipment_id: carga.id,
    cobertura,
    eventos: ordenados,
    lacunas,
    meta: { tem_mais: false, limite: 100, ordem },
  };
}

/** Rótulo curto do evento para a timeline (fonte única de tradução). */
export function rotuloDoEventoDaTimeline(tipo: string): string {
  switch (tipo) {
    case "shipment.created":
      return "Carga criada";
    case "carga_criada":
      return "Carga criada";
    case "shipment.updated":
      return "Carga atualizada";
    case "shipment_order.separado":
    case "pedido_separado":
      return "Pedido separado";
    case "shipment.separacao_lote":
      return "Separação em lote";
    case "shipment_order.status":
      return "Status do pedido alterado";
    case "shipment.rota.iniciada":
    case "rota_iniciada":
      return "Rota iniciada";
    case "shipment.rota.finalizada":
    case "rota_finalizada":
      return "Rota finalizada";
    case "shipment.rota.confirmada":
    case "rota_confirmada_pelo_motorista":
      return "Rota confirmada pelo motorista";
    case "shipment.rota.geocodificada":
      return "Endereço geocodificado";
    case "geocodificacao_solicitada":
      return "Pedido de geocodificação";
    case "shipment.rota.entrada_confirmada":
    case "entrada_confirmada":
      return "Entrada confirmada";
    case "shipment.proof_uploaded":
    case "comprovante":
      return "Comprovante registrado";
    case "pedido_entregue":
      return "Pedido entregue";
    case "shipment.fechamento_salvo":
    case "fechamento_salvo":
      return "Fechamento salvo";
    default:
      return tipo;
  }
}

/** Rótulo do estado do pino por parada (reexportado para conveniência da UI). */
export { estadoDoPinoDaParada };
