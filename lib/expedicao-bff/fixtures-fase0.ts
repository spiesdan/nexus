import { ErroBff } from "./erros";
import type {
  CargaDoMapa,
  EstadoDaCarga,
  EstadoEnsaio,
  FiltrosDaFila,
  RespostaMapa,
} from "./contratos-fase0";

/**
 * Adaptador determinístico da P3-Fase 0. ZERO chamada de rede/banco. Tudo aqui
 * é exemplo sintético e a tela exibe a faixa S-13 permanentemente.
 */
export const VERSAO_FIXTURE_FASE0 = "fase0-sintetica-v1";
export const GERADO_EM_FIXTURE_FASE0 = "2026-12-27T09:00:00.000Z";

const CARGAS: readonly CargaDoMapa[] = [
  {
    id: "fase0-carga-001",
    numero: "EX-0001",
    status: "active",
    placa: "SIN-1A01",
    veiculo_tipo: "Furgão",
    motorista_nome: "Motorista Exemplo A",
    cidade: "Campinas",
    uf: "SP",
    bairro: "Centro (exemplo)",
    latitude: -22.9056,
    longitude: -47.0608,
    ultima_posicao: { latitude: -22.9056, longitude: -47.0608, minutos_sem_sinal: 4, sem_sinal: false },
    ultima_posicao_em: "2026-12-27T08:56:00.000Z",
    paradas: [
      { id: "p1", ordem: 1, cidade: "Campinas", uf: "SP", situacao: "atual" },
      { id: "p2", ordem: 2, cidade: "Jundiaí", uf: "SP", situacao: "pendente" },
    ],
    timeline: [
      { id: "e1", tipo: "shipment.created", em: "2026-12-27T08:00:00.000Z", ator: "Operação Exemplo" },
      { id: "e2", tipo: "route.started", em: "2026-12-27T08:20:00.000Z", ator: "Motorista Exemplo A" },
      { id: "e3", tipo: "warehouse.unmapped.event", em: "2026-12-27T08:41:00.000Z", ator: "Sistema" },
    ],
  },
  {
    id: "fase0-carga-002",
    numero: "EX-0002",
    status: "queued",
    placa: "SIN-2B02",
    veiculo_tipo: "Caminhão baú",
    motorista_nome: "Motorista Exemplo B de Nome Comprido",
    cidade: "Sorocaba",
    uf: "SP",
    bairro: "Vila Exemplo",
    latitude: -23.5015,
    longitude: -47.4526,
    ultima_posicao: { latitude: -23.5015, longitude: -47.4526, minutos_sem_sinal: 18, sem_sinal: true },
    ultima_posicao_em: "2026-12-27T08:42:00.000Z",
    paradas: [{ id: "p3", ordem: 1, cidade: "Sorocaba", uf: "SP", situacao: "pendente" }],
    timeline: [
      { id: "e4", tipo: "shipment.created", em: "2026-12-27T07:30:00.000Z", ator: "Operação Exemplo" },
    ],
  },
  {
    id: "fase0-carga-003",
    numero: "EX-0003",
    status: "done",
    placa: "SIN-3C03",
    veiculo_tipo: "Van",
    motorista_nome: "Motorista Exemplo C",
    cidade: "São Paulo",
    uf: "SP",
    bairro: "Mooca (exemplo)",
    latitude: -23.5505,
    longitude: -46.6333,
    ultima_posicao: null,
    ultima_posicao_em: null,
    paradas: [{ id: "p4", ordem: 1, cidade: "São Paulo", uf: "SP", situacao: "concluida" }],
    timeline: [
      { id: "e5", tipo: "shipment.created", em: "2026-12-27T06:10:00.000Z", ator: "Operação Exemplo" },
      { id: "e6", tipo: "shipment.delivered", em: "2026-12-27T07:55:00.000Z", ator: "Motorista Exemplo C" },
    ],
  },
  {
    id: "fase0-carga-004",
    numero: "EX-0004",
    status: "issue",
    placa: "SIN-4D04",
    veiculo_tipo: "Sedan",
    motorista_nome: "Motorista Exemplo D",
    cidade: "Rio de Janeiro",
    uf: "RJ",
    bairro: "Centro (exemplo)",
    latitude: -22.9068,
    longitude: -43.1729,
    ultima_posicao: { latitude: -22.9068, longitude: -43.1729, minutos_sem_sinal: 2, sem_sinal: false },
    ultima_posicao_em: "2026-12-27T08:58:00.000Z",
    paradas: [{ id: "p5", ordem: 1, cidade: "Rio de Janeiro", uf: "RJ", situacao: "problema" }],
    timeline: [
      { id: "e7", tipo: "shipment.created", em: "2026-12-27T05:45:00.000Z", ator: "Operação Exemplo" },
    ],
  },
];

const ROTULOS_TIMELINE: Record<string, string> = {
  "shipment.created": "Carga criada",
  "route.started": "Rota iniciada",
  "order.separated": "Pedido separado",
  "shipment.updated": "Carga atualizada",
  "shipment.delivered": "Entrega registrada",
  "shipment.issue": "Problema registrado",
};

/** Nunca devolve o tipo cru (`shipment.*`) para a tela; desconhecido vira S-xx. */
export function rotularEventoTimeline(tipo: string): string {
  return ROTULOS_TIMELINE[tipo] ?? "Evento registrado";
}

export function listarCidadesFixture(): string[] {
  return [...new Set(CARGAS.map((c) => c.cidade))].sort((a, b) => a.localeCompare(b, "pt-BR"));
}

export function filtrarCargasFixture(cargas: readonly CargaDoMapa[], filtros: FiltrosDaFila): CargaDoMapa[] {
  const termo = filtros.busca.trim().toLocaleLowerCase("pt-BR");
  return cargas.filter((carga) => {
    if (filtros.status !== "todos" && carga.status !== filtros.status) return false;
    if (filtros.cidade && carga.cidade !== filtros.cidade) return false;
    if (!termo) return true;
    const alvo = [carga.numero, carga.placa, carga.motorista_nome, carga.cidade, carga.bairro]
      .join(" ")
      .toLocaleLowerCase("pt-BR");
    return alvo.includes(termo);
  });
}

/** Função pura consumida pelo cliente tipado e pelos testes de contrato. */
export function cargaRespostaFixture(opcoes: {
  estado?: EstadoEnsaio;
  filtros?: Partial<FiltrosDaFila>;
} = {}): RespostaMapa {
  const estado = opcoes.estado ?? "dados";
  if (estado === "erro") {
    throw new ErroBff(
      "UPSTREAM_UNAVAILABLE",
      "Não foi possível carregar as cargas agora. Tente novamente em instantes.",
      503,
      { codigo: "UPSTREAM_UNAVAILABLE" },
    );
  }
  if (estado === "erro-rede") {
    throw new ErroBff(
      "NETWORK_ERROR",
      "Não foi possível conectar ao serviço. Verifique sua conexão e tente novamente.",
      0,
      { codigo: "NETWORK_ERROR" },
    );
  }
  const filtros: FiltrosDaFila = {
    busca: opcoes.filtros?.busca ?? "",
    status: opcoes.filtros?.status ?? "todos",
    cidade: opcoes.filtros?.cidade ?? "",
  };
  const base = estado === "vazio" ? [] : [...CARGAS];
  return {
    cargas: filtrarCargasFixture(base, filtros),
    gerado_em: GERADO_EM_FIXTURE_FASE0,
    fonte: "fixture-fase0",
  };
}

export function cargaPorIdFixture(id: string): CargaDoMapa | null {
  return CARGAS.find((c) => c.id === id) ?? null;
}

export type { EstadoDaCarga };
