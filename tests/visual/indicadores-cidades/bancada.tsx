import * as React from "react";
import { createRoot } from "react-dom/client";

import { PainelIndicadores } from "@/app/app/indicadores/_dashboard";
import type { CidadeIndicador, DadosIndicadores } from "@/app/app/indicadores/_indicadores";

const vazio = new URLSearchParams(location.search).has("vazio");

type LinhaDaBancada = Pick<
  CidadeIndicador,
  | "chave"
  | "cidade"
  | "uf"
  | "codigoIbge"
  | "revisar"
  | "revisao"
  | "ufDivergente"
  | "pedidos"
  | "totalPedidosCents"
  | "faturadoCents"
  | "recebidoCents"
  | "participacaoPct"
  | "clientes"
> & {
  dia?: Partial<CidadeIndicador["dia"]>;
};

function linha(over: LinhaDaBancada): CidadeIndicador {
  const { dia, ...resto } = over;
  return {
    ...resto,
    revisar: over.revisar ?? false,
    revisao: over.revisao ?? null,
    ticketMedioCents: Math.round(over.totalPedidosCents / Math.max(1, over.pedidos)),
    dia: {
      pedidos: Math.min(1, over.pedidos),
      totalPedidosCents: over.pedidos > 0 ? over.totalPedidosCents : 0,
      faturadoCents: over.pedidos > 0 ? over.faturadoCents : 0,
      recebidoCents: over.recebidoCents,
      participacaoPct: over.pedidos > 0 ? over.participacaoPct : null,
      ticketMedioCents:
        over.pedidos > 0 ? Math.round(over.totalPedidosCents / Math.max(1, over.pedidos)) : 0,
      clientes: Math.min(1, over.clientes),
      ufDivergente: false,
      ...dia,
    },
  };
}

const cidades: CidadeIndicador[] = vazio
  ? []
  : [
      linha({
        chave: "ibge:4207858",
        cidade: "Irati",
        uf: "SC",
        codigoIbge: "4207858",
        ufDivergente: false,
        pedidos: 9,
        totalPedidosCents: 78_000_00,
        faturadoCents: 61_000_00,
        recebidoCents: 41_500_00,
        participacaoPct: 26.0,
        clientes: 7,
      }),
      linha({
        chave: "ibge:4110706",
        cidade: "Irati",
        uf: "PR",
        codigoIbge: "4110706",
        ufDivergente: false,
        pedidos: 6,
        totalPedidosCents: 51_000_00,
        faturadoCents: 42_000_00,
        recebidoCents: 28_000_00,
        participacaoPct: 17.0,
        clientes: 5,
      }),
      linha({
        chave: "ibge:4212056",
        cidade: "Palmeira",
        uf: "SC",
        codigoIbge: "4212056",
        ufDivergente: false,
        pedidos: 5,
        totalPedidosCents: 44_000_00,
        faturadoCents: 30_000_00,
        recebidoCents: 18_000_00,
        participacaoPct: 14.7,
        clientes: 4,
      }),
      linha({
        chave: "ibge:4117701",
        cidade: "Palmeira",
        uf: "PR",
        codigoIbge: "4117701",
        ufDivergente: false,
        pedidos: 4,
        totalPedidosCents: 36_000_00,
        faturadoCents: 24_000_00,
        recebidoCents: 12_000_00,
        participacaoPct: 12.0,
        clientes: 3,
      }),
      linha({
        chave: "rio negro|SC",
        cidade: "RIO NEGRO",
        uf: "SC",
        codigoIbge: null,
        revisar: true,
        ufDivergente: false,
        pedidos: 4,
        totalPedidosCents: 32_000_00,
        faturadoCents: 20_000_00,
        recebidoCents: null,
        participacaoPct: 10.7,
        clientes: 3,
      }),
      linha({
        chave: "ibge:4110102",
        cidade: "Imbituva",
        uf: "PR",
        codigoIbge: "4110102",
        ufDivergente: true,
        revisao: {
          cidade: "Imbituva",
          uf: "PR",
          variantes: ["Imbituva", "IMBITUVA"],
          ufsDivergentes: ["SC"],
          contatos: 4,
        },
        pedidos: 3,
        totalPedidosCents: 23_000_00,
        faturadoCents: 15_000_00,
        recebidoCents: 9_000_00,
        participacaoPct: 7.7,
        clientes: 2,
      }),
      linha({
        chave: "ibge:4210308",
        cidade: "majorvieira",
        uf: "SC",
        codigoIbge: "4210308",
        revisar: false,
        ufDivergente: false,
        revisao: {
          cidade: "majorvieira",
          uf: "SC",
          variantes: ["majorvieira", "Major vieira"],
          ufsDivergentes: [],
          contatos: 0,
        },
        pedidos: 5,
        totalPedidosCents: 860_20,
        faturadoCents: 600_00,
        recebidoCents: null,
        participacaoPct: 0.3,
        clientes: 5,
      }),
      linha({
        chave: "__sem_cidade__",
        cidade: "Sem cidade",
        uf: null,
        codigoIbge: null,
        ufDivergente: false,
        pedidos: 2,
        totalPedidosCents: 15_000_00,
        faturadoCents: 5_000_00,
        recebidoCents: null,
        participacaoPct: 5.0,
        clientes: 1,
      }),
    ];

const dados: DadosIndicadores = {
  mes: "2026-12",
  mesAtual: "2026-12",
  ehMesAtual: true,
  rotuloMes: "Dezembro de 2026",
  nomeLoja: "Loja",
  diaHoje: 22,
  serie: [],
  vendidoMes: 300_000_00,
  qtdMes: 36,
  vendidoHoje: 12_000_00,
  objetivo: null,
  pctObjetivo: null,
  necessarioDia: null,
  diasUteisRestantes: 0,
  previsaoMes: 0,
  faturado: 209_000_00,
  naoFaturado: 91_000_00,
  carteira: {
    ativos: 0,
    inativosRecentes: 0,
    inativosAntigos: 0,
    prospects: 0,
    cicloDias: 0,
    total: 0,
  },
  positivacao: {
    compraram: 0,
    base: 0,
    pct: 0,
    novos: 0,
    ativos: 0,
    inativosRecentes: 0,
    inativosAntigos: 0,
  },
  abc: { faixas: [], total: 0 },
  ranking: [],
  cidadesCortado: false,
  cidades,
  cidadesTotais: {
    pedidos: cidades.reduce((s, c) => s + c.pedidos, 0),
    totalPedidosCents: cidades.reduce((s, c) => s + c.totalPedidosCents, 0),
    faturadoCents: cidades.reduce((s, c) => s + c.faturadoCents, 0),
    recebidoCents: cidades.reduce((s, c) => s + (c.recebidoCents ?? 0), 0),
    clientes: cidades.reduce((s, c) => s + c.clientes, 0),
    dia: {
      pedidos: cidades.reduce((s, c) => s + c.dia.pedidos, 0),
      totalPedidosCents: cidades.reduce((s, c) => s + c.dia.totalPedidosCents, 0),
      faturadoCents: cidades.reduce((s, c) => s + c.dia.faturadoCents, 0),
      recebidoCents: cidades.reduce((s, c) => s + (c.dia.recebidoCents ?? 0), 0),
      clientes: cidades.reduce((s, c) => s + c.dia.clientes, 0),
    },
  },
  cidadesTitulosSemPedido: { qtd: 2, cents: 8_400_00 },
  titulosSemPedidoQtd: 2,
  titulosSemPedidoCents: 8_400_00,
  filtroVendedor: "",
  vendedores: [],
  cortado: false,
};

createRoot(document.getElementById("raiz")!).render(<PainelIndicadores dados={dados} />);
