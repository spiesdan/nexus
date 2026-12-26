/**
 * FIXTURES DA POC — Expedição v2 (F0).
 *
 * Dados 100% sintéticos: clientes, pedidos, motoristas, coordenadas e
 * eventos foram inventados para a prova visual. Nenhum dado real de cliente
 * ou de produção aparece aqui.
 *
 * A geometria da rota NÃO é sintética: veio do OSRM público em 26/12/2026
 * (ver `rota-osrm.json`), com distância, duração, provedor e horário do cálculo
 * guardados junto — a tela mostra a fonte em vez de fingir rua.
 */
import type { EstadoDoPino } from "@/lib/rotas/pinos";

import rotaOsrm from "./rota-osrm.json";

export interface EventoPoc {
  id: string;
  tipo: "rota" | "saida" | "chegada" | "entrega" | "ocorrencia" | "sinal";
  titulo: string;
  descricao?: string;
  dataHora: string;
  autor?: string;
}

export interface ParadaPoc {
  id: string;
  cargaId: string;
  ordem: number;
  cliente: string;
  endereco: string;
  cidade: string;
  lat: number | null;
  lng: number | null;
  estado: EstadoDoPino;
  pedidos: { numero: number; valorCents: number }[];
  eta?: string;
  semCoordenadaMotivo?: string;
  timeline: EventoPoc[];
}

export interface RotaPoc {
  provedor: string;
  fonte: string;
  calculadoEm: string;
  distanciaM: number;
  duracaoS: number;
  geometria: number[][];
}

export interface CargaPoc {
  id: string;
  numero: number;
  status: "em_rota" | "montando";
  placa: string;
  veiculoTipo: string;
  motorista: string;
  ultimaPosicao: { lat: number; lng: number; em: string } | null;
  paradas: ParadaPoc[];
  rota: RotaPoc | null;
  versaoRota: number;
  rotaPublicadaEm: string;
}

export const ORIGEM = {
  nome: "Depósito Central",
  endereco: "Rua Antônio Liller, 585 — Canoinhas/SC",
  lat: -26.177,
  lng: -50.39,
};

export const ROTA_OSRM: RotaPoc = rotaOsrm as RotaPoc;

function timelineBase(ordem: number, cliente: string, estado: EstadoDoPino): EventoPoc[] {
  const eventos: EventoPoc[] = [];
  if (estado === "entregue") {
    eventos.push(
      {
        id: `ev-${ordem}-chegada`,
        tipo: "chegada",
        titulo: "Chegada registrada",
        dataHora: `2026-12-25T11:${String(30 + ordem).padStart(2, "0")}:00.000Z`,
        autor: "Ana Ferreira",
      },
      {
        id: `ev-${ordem}-entrega`,
        tipo: "entrega",
        titulo: "Entrega confirmada",
        descricao: `Comprovante foto registrado em ${cliente}.`,
        dataHora: `2026-12-25T11:${String(40 + ordem).padStart(2, "0")}:00.000Z`,
        autor: "Ana Ferreira",
      },
    );
  } else if (estado === "atendimento") {
    eventos.push({
      id: `ev-${ordem}-atendimento`,
      tipo: "chegada",
      titulo: "Em atendimento no cliente",
      descricao: "Motorista chegou e está conferindo os volumes.",
      dataHora: "2026-12-25T14:28:00.000Z",
      autor: "Ana Ferreira",
    });
  } else if (estado === "proxima") {
    eventos.push({
      id: `ev-${ordem}-proxima`,
      tipo: "rota",
      titulo: "Próxima parada da rota",
      descricao: "Aguardando deslocamento do motorista.",
      dataHora: "2026-12-25T14:31:00.000Z",
    });
  } else if (estado === "problema") {
    eventos.push({
      id: `ev-${ordem}-problema`,
      tipo: "ocorrencia",
      titulo: "Cliente ausente no primeiro contato",
      descricao: "Tentativa registrada; nova visita prevista na sequência.",
      dataHora: "2026-12-25T13:52:00.000Z",
      autor: "Ana Ferreira",
    });
  }
  eventos.push({
    id: `ev-${ordem}-sinal`,
    tipo: "sinal",
    titulo: "Posição da carga atualizada",
    descricao: "Último sinal recebido do aparelho do motorista.",
    dataHora: "2026-12-25T14:32:00.000Z",
  });
  return eventos;
}

function parada(
  cargaId: string,
  ordem: number,
  cliente: string,
  endereco: string,
  cidade: string,
  lat: number | null,
  lng: number | null,
  estado: EstadoDoPino,
  pedidos: { numero: number; valorCents: number }[],
  extras: Partial<ParadaPoc> = {},
): ParadaPoc {
  return {
    id: `${cargaId}-p${ordem}`,
    cargaId,
    ordem,
    cliente,
    endereco,
    cidade,
    lat,
    lng,
    estado,
    pedidos,
    timeline: timelineBase(ordem, cliente, estado),
    ...extras,
  };
}

const PARADAS_042: ParadaPoc[] = [
  parada("c042", 1, "Mercado Bom Dia", "Rua Coronel Albuquerque, 120", "Canoinhas/SC", -26.17, -50.385, "entregue", [{ numero: 1041, valorCents: 32900 }], { eta: "08:07" }),
  parada("c042", 2, "Padaria Trigo Dourado", "Avenida dos Imigrantes, 45", "Canoinhas/SC", -26.1755, -50.399, "entregue", [{ numero: 1042, valorCents: 14500 }], { eta: "08:15" }),
  parada("c042", 3, "Farmácia Vida Plena", "Rua Vidal Ramos, 890", "Canoinhas/SC", -26.183, -50.381, "atendimento", [{ numero: 1043, valorCents: 8700 }, { numero: 1051, valorCents: 21300 }], { eta: "08:25" }),
  parada("c042", 4, "Lojas Horizonte", "Rua Barão do Rio Branco, 233", "Canoinhas/SC", -26.188, -50.4, "proxima", [{ numero: 1044, valorCents: 76200 }], { eta: "08:40" }),
  parada("c042", 5, "Restaurante Sabor da Serra", "Rua Duque de Caxias, 61", "Canoinhas/SC", -26.166, -50.402, "pendente", [{ numero: 1045, valorCents: 39800 }], { eta: "09:05" }),
  parada("c042", 6, "Auto Peças Roda Livre", "Rua Marechal Deodoro, 1400", "Canoinhas/SC", -26.181, -50.376, "pendente", [{ numero: 1046, valorCents: 118000 }], { eta: "09:25" }),
  parada("c042", 7, "Bazar Casa & Cia", "Rua Felipe Schmidt, 77", "Canoinhas/SC", -26.19, -50.39, "pendente", [{ numero: 1047, valorCents: 26400 }], { eta: "09:50" }),
  parada("c042", 8, "Pet Shop Amigo Fiel", "Rua das Acácias, 12", "Canoinhas/SC", -26.172, -50.394, "pendente", [{ numero: 1048, valorCents: 17900 }], { eta: "10:10" }),
  parada("c042", 9, "Ótica Foco Certo", "Rua Sete de Setembro, 505", "Canoinhas/SC", -26.185, -50.405, "problema", [{ numero: 1049, valorCents: 45600 }], { eta: "10:35" }),
  parada("c042", 10, "Supermercado Bom Preço", "Rua Caetano Costa, 410", "Canoinhas/SC", -26.179, -50.382, "pendente", [{ numero: 1050, valorCents: 53400 }], { eta: "11:00" }),
  parada(
    "c042",
    11,
    "Posto Serra Azul",
    "Rodovia BR-280, s/n — Canoinhas/SC",
    "Canoinhas/SC",
    null,
    null,
    "pendente",
    [{ numero: 1052, valorCents: 61200 }],
    {
      semCoordenadaMotivo: "Endereço sem número confirmado. O pino não é desenhado até a entrada ser validada.",
      timeline: [
        {
          id: "ev-serra-pendencia",
          tipo: "ocorrencia",
          titulo: "Endereço sem coordenada confiável",
          descricao: "A parada fica fora do mapa e na lista de pendências.",
          dataHora: "2026-12-25T08:05:00.000Z",
          autor: "Despacho",
        },
      ],
    },
  ),
];

const PARADAS_043: ParadaPoc[] = [
  parada("c043", 1, "Mercado Central", "Rua Felipe Schmidt, 210", "Mafra/SC", -26.1114, -49.8054, "pendente", [{ numero: 2011, valorCents: 48200 }]),
  parada("c043", 2, "Farmácia São José", "Avenida Getúlio Vargas, 88", "Mafra/SC", -26.115, -49.8, "pendente", [{ numero: 2012, valorCents: 21900 }]),
  parada("c043", 3, "Loja do Bairro", "Rua Marechal Floriano, 310", "Itaiópolis/SC", -26.533, -49.9, "pendente", [{ numero: 2013, valorCents: 37600 }]),
  parada("c043", 4, "Distribuidora Norte", "Rodovia BR-280, 920", "Três Barras/SC", -26.11, -50.32, "pendente", [{ numero: 2014, valorCents: 88400 }]),
  parada("c043", 5, "Casa Rural", "Estrada do Campo, s/n", "Papanduva/SC", -26.37, -50.14, "pendente", [{ numero: 2015, valorCents: 29700 }]),
  parada("c043", 6, "Armazém Esperança", "Rua Principal, 45", "Bela Vista do Toldo/SC", -26.2, -50.5, "pendente", [{ numero: 2016, valorCents: 34200 }]),
  parada("c043", 7, "Mercado do Produtor", "Avenida Brasil, 180", "Major Vieira/SC", -26.37, -50.33, "pendente", [{ numero: 2017, valorCents: 41800 }]),
  parada("c043", 8, "Comercial Iguaçu", "Rua Visconde de Taunay, 77", "Porto União/SC", -26.23, -51.08, "pendente", [{ numero: 2018, valorCents: 63900 }]),
];

export const CARGAS: CargaPoc[] = [
  {
    id: "c042",
    numero: 42,
    status: "em_rota",
    placa: "ABC1D23",
    veiculoTipo: "Van",
    motorista: "Ana Ferreira",
    ultimaPosicao: { lat: -26.1824, lng: -50.3818, em: "2026-12-25T14:32:00.000Z" },
    paradas: PARADAS_042,
    rota: ROTA_OSRM,
    versaoRota: 3,
    rotaPublicadaEm: "2026-12-25T10:02:00.000Z",
  },
  {
    id: "c043",
    numero: 43,
    status: "em_rota",
    placa: "XYZ9K88",
    veiculoTipo: "Furgão",
    motorista: "Bruno Alves",
    ultimaPosicao: null,
    paradas: PARADAS_043,
    rota: null,
    versaoRota: 1,
    rotaPublicadaEm: "2026-12-25T09:15:00.000Z",
  },
];

export const CARGA_INICIAL = CARGAS[0]!;
export const PARADA_INICIAL = PARADAS_042[2]!;

export const LEGENDA: EstadoDoPino[] = ["proxima", "atendimento", "pendente", "entregue", "problema"];

export function todasAsParadasComCoordenada(): ParadaPoc[] {
  return CARGAS.flatMap((c) => c.paradas).filter((p) => p.lat != null && p.lng != null);
}

export function formatarMoeda(cents: number): string {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function formatarHora(iso: string): string {
  return new Intl.DateTimeFormat("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "America/Sao_Paulo",
  }).format(new Date(iso));
}

export function formatarDataHora(iso: string): string {
  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "America/Sao_Paulo",
  }).format(new Date(iso));
}

export function formatarDistancia(metros: number): string {
  if (metros < 1000) return `${Math.round(metros)} m`;
  return `${(metros / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} km`;
}

export function formatarDuracao(segundos: number): string {
  const min = Math.round(segundos / 60);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const r = min % 60;
  return r === 0 ? `${h} h` : `${h} h ${String(r).padStart(2, "0")} min`;
}
