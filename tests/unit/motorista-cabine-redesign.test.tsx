import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getMock = vi.hoisted(() => vi.fn());
const postMock = vi.hoisted(() => vi.fn());
const patchMock = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: (...args: unknown[]) => getMock(...args),
    post: (...args: unknown[]) => postMock(...args),
    patch: (...args: unknown[]) => patchMock(...args),
  },
}));
vi.mock("@/app/app/expedicao/[id]/_mapa-rota", () => ({
  MapaRota: () => <div data-testid="mapa-mock" />,
}));

import { ApiError } from "@/lib/api/types";
import type { RotaCarregada } from "@/app/app/expedicao/[id]/_roteirizador";
import { ModoMotorista } from "@/app/app/expedicao/[id]/_motorista";

function parada(
  chave: string,
  cliente: string,
  pedidos: Array<{ order_id: string; numero: number; status: string }>,
  extra: Record<string, unknown> = {},
) {
  return {
    chave,
    destination_id: `dest-${chave}`,
    contact_id: `contato-${chave}`,
    cliente,
    fone: null,
    endereco: "Rua das Flores, S/N, Centro, Prudentópolis/PR",
    numero: "S/N",
    latitude: -25.2,
    longitude: -50.97,
    geo_status: "ok",
    geo_fonte: "nominatim:rua",
    campos_faltando: [],
    geo_motivo: null,
    entrada: null,
    pedidos: pedidos.map((p) => ({
      shipment_order_id: `so-${p.order_id}`,
      total_cents: 1000,
      ...p,
    })),
    itens: [{ codigo: "C1", nome: "Caixa de Copo", quantidade: 2 }],
    total_cents: 1000,
    ...extra,
  };
}

function rota(over: Partial<RotaCarregada> = {}): RotaCarregada {
  return {
    carga: {
      id: "carga-1",
      numero: 87,
      status: "em_rota",
      placa: "SAVEIRO",
      veiculo_tipo: null,
      motorista_nome: "BILL",
      origem_endereco: "Rua Antônio Liller, 585, Canoinhas/SC",
      origem_lat: -26.19,
      origem_lng: -50.39,
      retornar_origem: false,
      tempo_parada_min: 0,
      distancia_m: 12000,
      duracao_s: 1200,
      rota_geojson: null,
      rota_em: null,
      rota_versao: 0,
      rota_versao_confirmada: null,
      rota_confirmada_em: null,
      saida_prevista: null,
      started_at: null,
      finished_at: null,
    },
    paradas: [
      parada("p1", "M. LACHOVICZ & CIA LTDA", [
        { order_id: "o1", numero: 19754, status: "em_atendimento" },
        { order_id: "o2", numero: 19884, status: "em_rota" },
      ]),
      parada("p2", "Mercado Central", [{ order_id: "o3", numero: 19900, status: "em_rota" }]),
    ],
    ultima_posicao: null,
    ...over,
  };
}

function montar(rotaMock: RotaCarregada, opcoes: { imersivo?: boolean } = {}) {
  getMock.mockReset();
  postMock.mockReset();
  patchMock.mockReset();
  getMock.mockImplementation(async (url: string) => {
    if (url.includes("/rota")) return { data: rotaMock };
    return { data: [] };
  });
  postMock.mockResolvedValue({ data: {} });
  patchMock.mockResolvedValue({ data: {} });
  render(
    <ModoMotorista
      cargaId="carga-1"
      podeOperar
      imersivo={opcoes.imersivo ?? true}
      aoMudar={() => undefined}
    />,
  );
}

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  cleanup();
});

describe("cabine do motorista — redesenho (F1-F6)", () => {
  it("T1: próxima parada com chip de sem número, Entregar na dobra e roteiro no topo", async () => {
    montar(rota());
    expect(await screen.findByText("M. LACHOVICZ & CIA LTDA")).toBeInTheDocument();
    expect(screen.getByText(/Sem número · pino aproximado/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Entregar" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Roteiro/ })).toBeInTheDocument();
    expect(screen.getByText(/0 de 2 paradas/)).toBeInTheDocument();
  });

  it("AC-08/AC-25: S/N sem KM com entrada mostra 'Sem número' + 'Portão azul' + 'Ligar' no cartão fechado", async () => {
    montar(
      rota({
        paradas: [
          parada("p1", "M. LACHOVICZ & CIA LTDA", [{ order_id: "o1", numero: 1, status: "em_rota" }], {
            endereco: "Rua das Flores, S/N, CENTRO, Prudentópolis/PR",
            numero: "S/N",
            logradouro: null,
            fone: "(42) 99999-0100",
            entrada: {
              referencia: "Portão azul, ao lado do mercadinho",
              confirmacoes: 2,
              confirmada_em: null,
            },
          }),
        ],
      }),
    );
    expect(await screen.findByText("M. LACHOVICZ & CIA LTDA")).toBeInTheDocument();
    expect(screen.getByText(/Sem número · pino aproximado/)).toBeInTheDocument();
    expect(screen.getByText(/Portão azul, ao lado do mercadinho/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Ligar/ })).toBeInTheDocument();
    expect(screen.queryByText(/Marco de km/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Entregar" }));
    const foco = await screen.findByTestId("tela-parada");
    expect(within(foco).getByText(/Sem número — o pino pode não ser a porta/)).toBeInTheDocument();
    expect(within(foco).getByText(/Portão azul, ao lado do mercadinho/)).toBeInTheDocument();
    expect(within(foco).getByRole("link", { name: /Ligar/ })).toBeInTheDocument();
  });

  it("AC-08/AC-25: S/N com KM mostra 'Marco de km' + 'Portão azul' e não mostra 'Sem número'", async () => {
    montar(
      rota({
        paradas: [
          parada("p1", "M. LACHOVICZ & CIA LTDA", [{ order_id: "o1", numero: 1, status: "em_rota" }], {
            endereco:
              "Rua Marginal, S/N, S/N, KM 264 DA ROD BR 373, S/N, LINHA RIO DOS PATOS, Prudentópolis/PR",
            numero: "S/N",
            logradouro: null,
            fone: "(42) 99999-0100",
            entrada: {
              referencia: "Portão azul, ao lado do mercadinho",
              confirmacoes: 2,
              confirmada_em: null,
            },
          }),
        ],
      }),
    );
    expect(await screen.findByText("M. LACHOVICZ & CIA LTDA")).toBeInTheDocument();
    expect(screen.getByText(/Marco de km/)).toBeInTheDocument();
    expect(screen.getByText(/Portão azul, ao lado do mercadinho/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Ligar/ })).toBeInTheDocument();
    expect(screen.queryByText(/Sem número · pino aproximado/)).toBeNull();
  });

  it("T2 montando: só Iniciar rota, sem Entregar/Navegar/Cheguei; confirma antes de chamar a API", async () => {
    montar(
      rota({
        carga: { ...rota().carga, status: "montando" },
        paradas: [
          parada("p1", "Cliente Um", [{ order_id: "o1", numero: 1, status: "na_carga" }]),
        ],
      }),
    );
    expect(await screen.findByRole("button", { name: "Iniciar rota" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^(Entregar|Navegar|Cheguei)$/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Iniciar rota" }));
    const sheet = await screen.findByTestId("sheet-confirmar-iniciar");
    expect(sheet).toHaveTextContent("Iniciar a rota?");
    expect(sheet).toHaveTextContent(/1 parada/);
    expect(postMock).not.toHaveBeenCalled();
    fireEvent.click(within(sheet).getByRole("button", { name: "Iniciar rota" }));
    await waitFor(() => expect(postMock).toHaveBeenCalled());
    expect(postMock.mock.calls[0]?.[0]).toContain("/rota/iniciar");
  });

  it("T3 no modo gestor (não-imersivo) fica em portal no body, acima da casca/sidebar", async () => {
    montar(rota(), { imersivo: false });
    fireEvent.click(await screen.findByRole("button", { name: "Entregar" }));
    const foco = await screen.findByTestId("tela-parada");
    const cabine = screen.getByTestId("cabine-motorista");
    expect(cabine.contains(foco)).toBe(false);
    expect(foco.parentElement).toBe(document.body);
  });

  it("T3 multi-pedido: Entregar os 2 pedidos faz 2 PATCH sequenciais com Idempotency-Key e avança o progresso", async () => {
    montar(rota());
    fireEvent.click(await screen.findByRole("button", { name: "Entregar" }));
    const foco = await screen.findByTestId("tela-parada");
    expect(foco).toHaveTextContent("Entregar os 2 pedidos");
    fireEvent.click(screen.getByRole("button", { name: "Entregar os 2 pedidos" }));
    await waitFor(() => expect(patchMock).toHaveBeenCalledTimes(2));
    const chamadas = patchMock.mock.calls.map((c) => ({
      url: c[0] as string,
      body: c[1] as { status: string },
      opts: c[2] as { idempotencyKey?: string },
    }));
    expect(chamadas.every((c) => c.body.status === "entregue")).toBe(true);
    expect(new Set(chamadas.map((c) => c.opts.idempotencyKey)).size).toBe(2);
    await waitFor(() => expect(screen.queryByTestId("tela-parada")).toBeNull());
    await waitFor(() => expect(screen.getByText(/1 de 2 paradas/)).toBeInTheDocument());
    expect(screen.getByText(/Entrega registrada/)).toBeInTheDocument();
  });

  it("T3 sem rede: enfileira os desfechos no outbox e mostra faixa de pendência no cartão", async () => {
    montar(rota());
    patchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    fireEvent.click(await screen.findByRole("button", { name: "Entregar" }));
    fireEvent.click(await screen.findByRole("button", { name: "Entregar os 2 pedidos" }));
    await waitFor(() => expect(patchMock).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByTestId("tela-parada")).toBeNull());
    const itens = JSON.parse(localStorage.getItem("entregas-outbox-v1") ?? "[]") as unknown[];
    expect(itens).toHaveLength(2);
    expect((await screen.findAllByText(/2 entregas salvas no aparelho/)).length).toBeGreaterThan(0);
  });

  it("AC-17: Tentar de novo mantém a tela de erro e mostra Tentando… até o GET responder", async () => {
    let liberar!: (valor: unknown) => void;
    const segunda = new Promise((ok) => {
      liberar = ok;
    });
    getMock.mockReset();
    getMock
      .mockRejectedValueOnce(new ApiError(503, "servico_indisponivel", undefined, "req-1"))
      .mockReturnValueOnce(segunda);
    render(<ModoMotorista cargaId="carga-1" podeOperar imersivo aoMudar={() => undefined} />);

    const retry = await screen.findByRole("button", { name: "Tentar de novo" });
    fireEvent.click(retry);

    const tentando = await screen.findByRole("button", { name: /Tentando…/ });
    expect(tentando).toBeDisabled();
    expect(tentando).toHaveAttribute("aria-busy", "true");
    expect(screen.getByTestId("tela-erro")).toBeInTheDocument();
    expect(screen.queryByText("Preparando sua rota…")).toBeNull();

    liberar({ data: rota() });
    expect(await screen.findByText("M. LACHOVICZ & CIA LTDA")).toBeInTheDocument();
    expect(screen.queryByTestId("tela-erro")).toBeNull();
  });

  it("T6 404: explica que a carga não está disponível e oferece saída", async () => {
    getMock.mockReset();
    getMock.mockRejectedValue(new ApiError(404, "not_found", undefined, "req-1"));
    render(<ModoMotorista cargaId="carga-1" podeOperar imersivo aoMudar={() => undefined} />);
    expect(await screen.findByText("Esta carga não está mais disponível")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Voltar para minhas cargas" })).toBeInTheDocument();
  });
});
