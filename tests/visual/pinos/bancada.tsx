/**
 * BANCADA VISUAL DOS PINOS v2 — o componente REAL, com 28 paradas.
 *
 * Não é mock: monta o mesmo `MapaRota` de `/app/expedicao/[id]`, com MapLibre,
 * e os mesmos tokens de `lib/rotas/pinos.ts`. O dado é sintético (nenhum
 * cliente real) e cobre os cinco estados, pino aproximado e parada fora do
 * mapa. Serve para o antes/depois do PR; a medição oficial é do QA na Carga 059.
 */
import * as React from "react";
import { createRoot } from "react-dom/client";

import { MapaRota, type PontoParadaMapa } from "@/app/app/expedicao/[id]/_mapa-rota";

const ORIGEM = { lat: -26.177, lng: -50.39, endereco: "Rua Antônio Liller, 585 — Canoinhas/SC" };

const ESTADOS: PontoParadaMapa["estado"][] = [
  "proxima",
  "atendimento",
  "atendimento",
  "atendimento",
  "problema",
  "problema",
  "problema",
  "entregue",
  "entregue",
  "entregue",
  "entregue",
  "entregue",
  "entregue",
  "entregue",
  "entregue",
  "pendente",
  "pendente",
  "pendente",
  "pendente",
  "pendente",
  "pendente",
  "pendente",
  "pendente",
  "pendente",
  "pendente",
  "pendente",
  "pendente",
  "pendente",
];

const CLIENTES = [
  "Mercado Bom Dia",
  "Padaria Trigo Dourado",
  "Farmácia Vida Plena",
  "Lojas Horizonte",
  "Restaurante Sabor da Serra",
  "Auto Peças Roda Livre",
  "Bazar Casa & Cia",
];

// `?fora` fotografa o caso "fora do mapa": todas as paradas sem coordenada.
const somenteFora =
  typeof location !== "undefined" && new URLSearchParams(location.search).has("fora");

const paradas: PontoParadaMapa[] = ESTADOS.map((estado, i) => {
  // Duas paradas fora do mapa, como numa carga real: existem na lista, não no
  // desenho. A legenda mostra a contagem.
  const foraDoMapa = somenteFora || i >= 26;
  const angulo = (i / 26) * Math.PI * 2;
  const raio = 0.004 + (i % 5) * 0.0016;
  return {
    chave: `p${i + 1}`,
    cliente: `${CLIENTES[i % CLIENTES.length]} ${i + 1}`,
    contact_id: `c${i + 1}`,
    endereco: `Rua Exemplo, ${100 + i} — Canoinhas/SC`,
    fone: "(47) 90000-0000",
    lat: foraDoMapa ? null : ORIGEM.lat + Math.sin(angulo) * raio,
    lng: foraDoMapa ? null : ORIGEM.lng + Math.cos(angulo) * raio,
    ordem: i + 1,
    estado,
    precisao: i % 4 === 0 ? "aproximada" : "confirmada",
    entrada: i === 1 ? { referencia: "portão azul", confirmacoes: 2 } : null,
    semNumero: i === 3,
    pedidos: [
      {
        order_id: `o${i + 1}`,
        numero: 1200 + i,
        total_cents: 12_500 + i * 1_100,
        status: "em_rota",
      },
    ],
  };
});

const comCoord = paradas.filter((p) => p.lat != null && p.lng != null);
const geometria: number[][] = [
  [ORIGEM.lng, ORIGEM.lat],
  ...comCoord.slice(0, 10).map((p) => [p.lng as number, p.lat as number]),
];

function Bancada() {
  const [selecionada, setSelecionada] = React.useState<string | null>(null);
  return (
    <div className="mx-auto w-full max-w-[1520px] p-4">
      <h1 className="mb-2 text-base font-semibold text-text">
        Pinos do mapa — 28 paradas (dado sintético)
      </h1>
      <p className="mb-3 text-xs text-muted-foreground">
        1 próxima · 3 em atendimento · 3 problema · 8 entregues · 11 na fila · 2 fora do mapa
      </p>
      <div id="mapa-captura">
        <MapaRota
          altura="min(72vh, 640px)"
          paradas={paradas}
          geometria={somenteFora ? [] : geometria}
          origem={somenteFora ? null : ORIGEM}
          motorista={somenteFora ? null : { lat: ORIGEM.lat + 0.002, lng: ORIGEM.lng - 0.001 }}
          rastro={[
            [ORIGEM.lat, ORIGEM.lng],
            [ORIGEM.lat + 0.0008, ORIGEM.lng - 0.0004],
            [ORIGEM.lat + 0.0015, ORIGEM.lng - 0.0007],
          ]}
          modoMarcar={false}
          pinoPendente={null}
          aoClicarMapa={() => undefined}
          aoAcaoParada={() => undefined}
          selecionada={selecionada}
          aoSelecionar={setSelecionada}
        />
      </div>
    </div>
  );
}

const raiz = document.getElementById("raiz");
if (!raiz) throw new Error("bancada: #raiz ausente");

createRoot(raiz).render(<Bancada />);
