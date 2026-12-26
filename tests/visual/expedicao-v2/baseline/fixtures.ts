/**
 * FIXTURES DA BANCADA DE BASELINE — Expedição atual (lista de cargas).
 *
 * Dados sintéticos, nomes e valores inventados. Nenhum cliente real aparece.
 * O objetivo é fotografar o componente real `ExpedicaoClient` com a mesma
 * forma de dado que `/app/expedicao` entrega no servidor.
 */
import type { ProgressoDaCarga } from "@/app/app/expedicao/_client";
import type { ExcecaoDoDespacho } from "@/lib/expedicao/excecoes-do-despacho";
import type { SituacaoDaExpedicao } from "@/lib/expedicao/situacao-da-expedicao";
import type { Carga } from "@/lib/schemas/expedicao";

export const CARGAS: Carga[] = [
  {
    id: "carga-042",
    numero: 42,
    placa: "ABC1D23",
    veiculo_tipo: "Van",
    motorista_nome: "Ana Ferreira",
    status: "em_rota",
    created_at: "2026-12-24T10:15:00.000Z",
    updated_at: "2026-12-24T11:40:00.000Z",
  },
  {
    id: "carga-043",
    numero: 43,
    placa: "XYZ9K88",
    veiculo_tipo: "Furgão",
    motorista_nome: "Bruno Alves",
    status: "em_rota",
    created_at: "2026-12-24T10:40:00.000Z",
    updated_at: "2026-12-24T11:55:00.000Z",
  },
  {
    id: "carga-044",
    numero: 44,
    placa: "QRS2E45",
    veiculo_tipo: "Utilitário",
    motorista_nome: "Carla Nunes",
    status: "montando",
    created_at: "2026-12-24T12:10:00.000Z",
    updated_at: "2026-12-24T12:20:00.000Z",
  },
  {
    id: "carga-041",
    numero: 41,
    placa: "ABC1D23",
    veiculo_tipo: "Van",
    motorista_nome: "Ana Ferreira",
    status: "concluida",
    created_at: "2026-12-23T09:30:00.000Z",
    updated_at: "2026-12-23T17:05:00.000Z",
  },
];

export const PROGRESSO: Record<string, ProgressoDaCarga> = {
  "carga-042": {
    total: 10,
    entregues: 4,
    devolvidos: 0,
    cidades: ["Canoinhas", "Três Barras"],
    semCidade: 0,
    semCoordenada: 0,
    veiculos: ["ABC1D23"],
    motoristas: ["Ana Ferreira"],
  },
  "carga-043": {
    total: 7,
    entregues: 2,
    devolvidos: 1,
    cidades: ["Mafra", "Itaiópolis"],
    semCidade: 0,
    semCoordenada: 1,
    veiculos: ["XYZ9K88"],
    motoristas: ["Bruno Alves"],
  },
  "carga-044": {
    total: 5,
    entregues: 0,
    devolvidos: 0,
    cidades: ["Canoinhas"],
    semCidade: 0,
    semCoordenada: 0,
    veiculos: ["QRS2E45"],
    motoristas: ["Carla Nunes"],
  },
  "carga-041": {
    total: 8,
    entregues: 8,
    devolvidos: 0,
    cidades: ["Canoinhas"],
    semCidade: 0,
    semCoordenada: 0,
    veiculos: ["ABC1D23"],
    motoristas: ["Ana Ferreira"],
  },
};

export const SITUACAO: SituacaoDaExpedicao = {
  cargas: { naRua: 2, montando: 1, concluidas: 1 },
  pedidos: { naRua: 17, montando: 5, concluidas: 8, aguardando: 12 },
  valorAguardandoCents: 1_284_900,
  totalDePedidos: 42,
  situacaoPorPedido: {},
};

export const EXCECOES: ExcecaoDoDespacho[] = [
  {
    chave: "sem_localizacao",
    rotulo: "Sem localização",
    quantidade: 1,
    cargaIds: ["carga-043"],
    urgente: true,
  },
];

export const TEXTOS = {
  titulo: "Expedição",
  subtitulo: "Cargas do transporte próprio e pedidos aguardando embarque.",
  nova: "Nova carga",
  cargas: "Cargas",
  vazias: "Nenhuma carga ainda",
  embarcaveis: "Aguardando embarque",
  verRomaneio: "Romaneio (PDF)",
  frota: "Frota",
};
