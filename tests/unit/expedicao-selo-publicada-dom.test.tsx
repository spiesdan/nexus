import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ConfirmacaoProvider } from "@/components/nexus-ui/forms/ConfirmacaoProvider";
import { apiClient } from "@/lib/api/client";
import { createClient } from "@/lib/supabase/browser";
import {
  Roteirizador,
  type ParadaRotaApi,
  type RotaCarregada,
} from "@/app/app/expedicao/[id]/_roteirizador";

/**
 * O SELO DA ROTA É MEDIDO NO DOM, NÃO SÓ NA FUNÇÃO PURA.
 *
 * O PR #987 provou `seloDaRota()` em `lib/rotas/publicacao.test.ts`; falta a
 * metade que o operador vê: a fiação do selo, do botão e da faixa no
 * `_roteirizador`. Este arquivo monta o componente de verdade, com a API
 * dublada, e lê o cabeçalho da seção.
 *
 * A regra do aceite:
 *
 * - `montando` com ordem salva (`rota_em` preenchido) → **Proposta** e o
 *   botão **Publicar rota** continua ali: é o caminho para publicar;
 * - `em_rota` com `started_at` → **Publicada**, faixa com a data de INÍCIO
 *   (não a de `rota_em`, que é gravada ao salvar a ordem) e sem o botão de
 *   publicar;
 * - `em_rota` com ordem alterada → continua **Publicada**, com o aviso e
 *   **Publicar nova versão**;
 * - em nenhum estado o selo **Publicada** coexiste com
 *   `[data-testid=publicar-rota]`.
 */

vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
  },
}));

vi.mock("@/lib/supabase/browser", () => ({ createClient: vi.fn() }));

vi.mock("@/app/app/expedicao/[id]/_mapa-rota", () => ({
  MapaRota: () => <div data-testid="mapa" />,
}));

vi.mock("@/app/app/expedicao/[id]/_recuperacao", () => ({
  PainelRecuperacao: () => null,
}));

const CARGA_ID = "11111111-1111-4111-8111-111111111111";
const SALVA_EM = "2026-11-20T10:00:00.000Z";
const SAIU_EM = "2026-11-28T17:45:00.000Z";

const PARADA_A: ParadaRotaApi = {
  chave: "a",
  destination_id: "destino-a",
  contact_id: "contato-a",
  cliente: "Cliente A",
  fone: null,
  endereco: "Rua A, 10",
  numero: "10",
  latitude: -26.3,
  longitude: -48.8,
  geo_status: "ok",
  geo_fonte: "manual",
  entrada: null,
  pedidos: [
    {
      shipment_order_id: "pedido-a",
      order_id: "order-a",
      numero: 1,
      total_cents: 10000,
      status: "na_carga",
    },
  ],
  itens: [{ codigo: "P1", nome: "Produto 1", quantidade: 1 }],
  total_cents: 10000,
};

const PARADA_B: ParadaRotaApi = {
  ...PARADA_A,
  chave: "b",
  destination_id: "destino-b",
  contact_id: "contato-b",
  cliente: "Cliente B",
  endereco: "Rua B, 20",
  numero: "20",
  latitude: -26.31,
  longitude: -48.81,
  pedidos: [
    {
      shipment_order_id: "pedido-b",
      order_id: "order-b",
      numero: 2,
      total_cents: 20000,
      status: "na_carga",
    },
  ],
  total_cents: 20000,
};

function carga(
  status: string,
  extras: Partial<RotaCarregada["carga"]> = {},
): RotaCarregada {
  return {
    carga: {
      id: CARGA_ID,
      numero: 56,
      status,
      placa: "ABC1D23",
      veiculo_tipo: null,
      motorista_nome: "João",
      origem_endereco: "Rua da Origem, 1",
      origem_lat: -26.3,
      origem_lng: -48.8,
      retornar_origem: false,
      tempo_parada_min: 8,
      distancia_m: null,
      duracao_s: null,
      rota_geojson: null,
      rota_em: SALVA_EM,
      rota_versao: 1,
      rota_versao_confirmada: null,
      rota_confirmada_em: null,
      saida_prevista: null,
      started_at: null,
      finished_at: null,
      ...extras,
    },
    paradas: [PARADA_A, PARADA_B],
    itens: [{ separado_em: "2026-11-20T09:00:00.000Z" }],
    ultima_posicao: null,
    distribuicao: null,
  };
}

/**
 * Monta o roteirizador e devolve o cabeçalho da seção — onde vivem o selo, a
 * ação de publicar e a faixa "Publicada em". Fora desse recorte, "Proposta"
 * também nomeia o estado da distribuição por veículo, e o teste mediria o
 * selo errado.
 */
async function montar(rota: RotaCarregada) {
  vi.mocked(apiClient.get).mockImplementation(async (url: string) => {
    if (url.endsWith("/rota")) return { data: rota };
    if (url.endsWith("/fleet")) return { data: { veiculos: [], motoristas: [] } };
    if (url.includes("/rota/posicao")) return { data: { posicoes: [] } };
    throw new Error(`GET inesperado no teste: ${url}`);
  });

  render(
    <ConfirmacaoProvider>
      <Roteirizador cargaId={CARGA_ID} podeOperar aoMudar={vi.fn()} />
    </ConfirmacaoProvider>,
  );

  const titulo = await screen.findByRole("heading", { name: "Mapa e ordem de entrega" });
  const cabecalho = titulo.parentElement?.parentElement;
  expect(cabecalho, "cabeçalho da seção de rota não encontrado").not.toBeNull();
  return within(cabecalho as HTMLElement);
}

beforeEach(() => {
  const canal = {
    on: vi.fn(),
    subscribe: vi.fn(),
  };
  canal.on.mockReturnValue(canal);
  canal.subscribe.mockReturnValue(canal);
  vi.mocked(createClient).mockReturnValue({
    channel: () => canal,
    removeChannel: vi.fn(async () => undefined),
  } as never);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("selo da rota no DOM", () => {
  it("montando com ordem salva mostra Proposta e mantém o botão Publicar rota", async () => {
    // `rota_em` preenchido é o caso do defeito: a ordem foi salva, mas a carga
    // não saiu. O selo não pode virar Publicada, e o botão é o próximo passo.
    const cabecalho = await montar(carga("montando"));

    expect(cabecalho.getByText("Proposta", { exact: true })).toBeInTheDocument();
    expect(cabecalho.getByTestId("publicar-rota")).toBeInTheDocument();
    expect(cabecalho.queryByText("Publicada", { exact: true })).toBeNull();
  });

  it("em rota mostra Publicada com a data de started_at e sem o botão Publicar rota", async () => {
    const cabecalho = await montar(
      carga("em_rota", {
        rota_em: SALVA_EM,
        started_at: SAIU_EM,
        rota_versao: 4,
        rota_versao_confirmada: 4,
      }),
    );

    expect(cabecalho.getByText("Publicada", { exact: true })).toBeInTheDocument();
    expect(cabecalho.queryByTestId("publicar-rota")).toBeNull();

    const faixa = cabecalho.getByText(/Publicada em/);
    expect(faixa.textContent).toContain(new Date(SAIU_EM).toLocaleString("pt-BR"));
    expect(faixa.textContent).not.toContain(new Date(SALVA_EM).toLocaleString("pt-BR"));
    expect(faixa.textContent).toContain("versão 4");
  });

  it("em rota com ordem alterada continua Publicada e oferece Publicar nova versão", async () => {
    const rota = carga("em_rota", {
      rota_em: "2026-11-28T18:00:00.000Z",
      started_at: SAIU_EM,
      rota_versao: 4,
      rota_versao_confirmada: 4,
    });
    // A distribuição confirmada é lida como a ordem da tela; invertê-la simula
    // a sequência salva DEPOIS da saída para a rua (é o que `diferencaDaOrdem`
    // compara com `rota.paradas`).
    rota.distribuicao = {
      id: "distribuicao-1",
      versao: 5,
      algoritmo: "manual",
      veiculos: [
        {
          veiculo_id: null,
          motorista_id: null,
          placa: null,
          motorista_nome: null,
          paradas: ["b", "a"],
          chegadas_s: [],
          distancia_m: null,
          duracao_s: null,
          carga_kg: 0,
          carga_m3: 0,
        },
      ],
      distancia_m: null,
      duracao_s: null,
      tempo_execucao_ms: null,
      criado_em: "2026-11-28T18:00:00.000Z",
    };

    const cabecalho = await montar(rota);

    expect(cabecalho.getByText("Publicada", { exact: true })).toBeInTheDocument();
    expect(cabecalho.queryByTestId("publicar-rota")).toBeNull();

    const aviso = screen.getByTestId("alteracoes-nao-publicadas");
    expect(aviso).toHaveTextContent("alterações que o motorista ainda não recebeu");
    expect(within(aviso).getByRole("button", { name: "Publicar nova versão" })).toBeInTheDocument();
  });

  it.each([
    ["montando", () => carga("montando")],
    ["em_rota", () => carga("em_rota", { started_at: SAIU_EM })],
    [
      "em_rota com alteração",
      () => {
        const rota = carga("em_rota", { started_at: SAIU_EM });
        rota.distribuicao = {
          id: "distribuicao-1",
          versao: 5,
          algoritmo: "manual",
          veiculos: [
            {
              veiculo_id: null,
              motorista_id: null,
              paradas: ["b", "a"],
              chegadas_s: [],
              distancia_m: null,
              duracao_s: null,
              carga_kg: 0,
              carga_m3: 0,
            },
          ],
          distancia_m: null,
          duracao_s: null,
          tempo_execucao_ms: null,
          criado_em: "2026-11-28T18:00:00.000Z",
        };
        return rota;
      },
    ],
  ])("invariante: Publicada e Publicar rota nunca coexistem (%s)", async (_nome, fabrica) => {
    const cabecalho = await montar(fabrica());

    const temSeloPublicada = cabecalho.queryByText("Publicada", { exact: true }) !== null;
    const temBotaoPublicar = cabecalho.queryByTestId("publicar-rota") !== null;

    expect(temSeloPublicada && temBotaoPublicar).toBe(false);
  });
});
