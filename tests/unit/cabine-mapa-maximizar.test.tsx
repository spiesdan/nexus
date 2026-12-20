import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getMock = vi.hoisted(() => vi.fn());
const postMock = vi.hoisted(() => vi.fn());
const patchMock = vi.hoisted(() => vi.fn());
const traduzir = vi.hoisted(() => (s: string) => s);
const mapaMock = vi.hoisted(() => ({
  atual: null as Record<string, unknown> | null,
  montagens: 0,
  desmontagens: 0,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => traduzir }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: (...args: unknown[]) => getMock(...args),
    post: (...args: unknown[]) => postMock(...args),
    patch: (...args: unknown[]) => patchMock(...args),
  },
}));
vi.mock("@/app/app/expedicao/[id]/_mapa-rota", async () => {
  const React = await import("react");
  return {
    MapaRota: (props: Record<string, unknown>) => {
      mapaMock.atual = props;
      React.useEffect(() => {
        mapaMock.montagens += 1;
        return () => {
          mapaMock.desmontagens += 1;
        };
      }, []);
      return React.createElement("div", { "data-testid": "mapa-mock" });
    },
  };
});

import type { RotaCarregada } from "@/app/app/expedicao/[id]/_roteirizador";
import { ModoMotorista } from "@/app/app/expedicao/[id]/_motorista";

const DESC_GEOLOCATION = Object.getOwnPropertyDescriptor(navigator, "geolocation");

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
        { order_id: "o1", numero: 19754, status: "em_rota" },
        { order_id: "o2", numero: 19884, status: "em_rota" },
      ]),
      parada("p2", "Mercado Central", [{ order_id: "o3", numero: 19900, status: "em_rota" }]),
    ],
    ultima_posicao: null,
    ...over,
  };
}

function montar(rotaMock: RotaCarregada) {
  getMock.mockReset();
  postMock.mockReset();
  patchMock.mockReset();
  getMock.mockImplementation(async (url: string) => {
    if (url.endsWith("/rota")) return { data: rotaMock };
    if (url.includes("/api/v1/rotas")) {
      return { data: { geometria: [[-50.97, -25.2]], distancia_m: 1500, duracao_s: 300 } };
    }
    return { data: [] };
  });
  postMock.mockResolvedValue({ data: {} });
  patchMock.mockResolvedValue({ data: {} });
  render(<ModoMotorista cargaId="carga-1" podeOperar imersivo aoMudar={() => undefined} />);
}

function comGeolocalizacao(lat: number, lng: number) {
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: {
      watchPosition: vi.fn((ok: PositionCallback) => {
        ok({ coords: { latitude: lat, longitude: lng } } as GeolocationPosition);
        return 1;
      }),
      clearWatch: vi.fn(),
      getCurrentPosition: vi.fn((ok: PositionCallback) => {
        ok({ coords: { latitude: lat, longitude: lng } } as GeolocationPosition);
      }),
    },
  });
}

beforeEach(() => {
  localStorage.clear();
  mapaMock.atual = null;
  mapaMock.montagens = 0;
  mapaMock.desmontagens = 0;
  if (DESC_GEOLOCATION) Object.defineProperty(navigator, "geolocation", DESC_GEOLOCATION);
  else delete (navigator as unknown as { geolocation?: unknown }).geolocation;
});
afterEach(() => {
  cleanup();
  if (DESC_GEOLOCATION) Object.defineProperty(navigator, "geolocation", DESC_GEOLOCATION);
  else delete (navigator as unknown as { geolocation?: unknown }).geolocation;
});

describe("cabine mobile — maximizar mapa e Ver ruas", () => {
  it("normal → expandido → normal: Ampliar/Recolher 48px, aria, foco, anúncio e sem remontar o mapa", async () => {
    montar(rota());
    await screen.findByText("M. LACHOVICZ & CIA LTDA");

    // O efeito passivo do MapaRota pode rodar depois do primeiro texto da
    // cabine (sob carga o CI já leu montagensAntes=0 e o mapa montou no clique).
    // Espera a montagem inicial ANTES do baseline; o que se prova em seguida é
    // que Ampliar/Recolher não remonta nem desmonta o mapa.
    await screen.findByTestId("mapa-mock");
    await waitFor(() => expect(mapaMock.montagens).toBe(1));
    expect(mapaMock.desmontagens).toBe(0);

    const alternar = screen.getByTestId("alternar-mapa");
    expect(alternar).toHaveAccessibleName("Ampliar mapa e recolher o painel da parada");
    expect(alternar).toHaveAttribute("aria-expanded", "false");
    expect(alternar).toHaveAttribute("aria-controls", "painel-parada");
    expect(alternar.className).toContain("h-12");
    expect(alternar.className).toContain("min-h-12");
    expect(document.getElementById("painel-parada")).toBeInTheDocument();
    expect(screen.queryByTestId("painel-compacto")).toBeNull();

    const osmNormal = screen.getByRole("link", { name: /OpenStreetMap contributors/i });
    expect(osmNormal).toHaveAttribute("href", "https://www.openstreetmap.org/copyright");
    expect(osmNormal).toHaveAttribute("target", "_blank");
    expect(osmNormal.getAttribute("rel")).toContain("noopener");
    expect(osmNormal.getAttribute("rel")).toContain("noreferrer");

    const montagensAntes = mapaMock.montagens;
    alternar.focus();
    fireEvent.click(alternar);

    expect(alternar).toHaveFocus();
    expect(alternar).toHaveAttribute("aria-expanded", "true");
    expect(alternar).toHaveAccessibleName("Recolher mapa e mostrar o painel da parada");
    expect(screen.getByTestId("anuncio-mapa")).toHaveTextContent("Mapa ampliado.");
    expect(screen.getByTestId("painel-compacto")).toBeInTheDocument();
    expect(screen.getByText("Próxima parada · 1 de 2")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Entregar" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Navegar/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Cheguei/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Ver rota inteira/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Ver ruas$/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /OpenStreetMap contributors/i })).toBeVisible();
    // O mesmo mapa permaneceu montado durante a alternância.
    expect(mapaMock.montagens).toBe(montagensAntes);
    expect(mapaMock.desmontagens).toBe(0);

    fireEvent.click(alternar);
    expect(alternar).toHaveFocus();
    expect(alternar).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByTestId("anuncio-mapa")).toHaveTextContent("Painel da parada restaurado.");
    expect(screen.queryByTestId("painel-compacto")).toBeNull();
    expect(mapaMock.montagens).toBe(montagensAntes);
    expect(mapaMock.desmontagens).toBe(0);
  });

  it("Ver ruas sem GPS foca a próxima parada, sem ligar seguir e sem chamar OSRM", async () => {
    montar(rota());
    await screen.findByText("M. LACHOVICZ & CIA LTDA");
    const getsAntes = getMock.mock.calls.length;

    const verRuas = screen.getByRole("button", { name: /^Ver ruas$/ });
    expect(verRuas.className).toContain("h-12");
    expect(verRuas).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(verRuas);

    expect(mapaMock.atual?.focoDeRua).toEqual({ nonce: 1, lat: -25.2, lng: -50.97 });
    expect(mapaMock.atual?.seguir).toBe(false);
    expect(postMock).not.toHaveBeenCalled();
    expect(patchMock).not.toHaveBeenCalled();
    expect(getMock.mock.calls.length).toBe(getsAntes);
    expect(verRuas).toHaveAttribute("aria-pressed", "false");
  });

  it("Ver ruas sem alvo mostra a snackbar de GPS e não mexe no mapa", async () => {
    montar(
      rota({
        paradas: [
          parada(
            "p1",
            "Cliente Sem Coordenada",
            [{ order_id: "o1", numero: 1, status: "em_rota" }],
            { latitude: null, longitude: null },
          ),
        ],
      }),
    );
    await screen.findByText("Cliente Sem Coordenada");

    fireEvent.click(screen.getByRole("button", { name: /^Ver ruas$/ }));
    expect(screen.getByTestId("snackbar-motorista")).toHaveTextContent(
      "Ligue o GPS para ver as ruas.",
    );
    expect(mapaMock.atual?.focoDeRua).toBeNull();
  });

  it("Ver ruas com GPS foca o motorista em rua e liga seguir; Ver rota inteira desliga e recentraliza", async () => {
    comGeolocalizacao(-25.23, -50.91);
    montar(rota());
    await screen.findByText("M. LACHOVICZ & CIA LTDA");
    await waitFor(() => expect(mapaMock.atual?.motorista).toEqual({ lat: -25.23, lng: -50.91 }));

    const verRuas = screen.getByRole("button", { name: /^Ver ruas$/ });
    fireEvent.click(verRuas);
    expect(mapaMock.atual?.focoDeRua).toEqual({ nonce: 1, lat: -25.23, lng: -50.91 });
    expect(mapaMock.atual?.seguir).toBe(true);
    expect(verRuas).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(screen.getByRole("button", { name: /Ver rota inteira/ }));
    expect(mapaMock.atual?.seguir).toBe(false);
    expect(mapaMock.atual?.recentralizarNonce).toBe(1);
    expect(verRuas).toHaveAttribute("aria-pressed", "false");
    expect(postMock).not.toHaveBeenCalled();
  });

  it("expandido mantém Iniciar rota e Ver roteiro no estado montando", async () => {
    montar(
      rota({
        carga: { ...rota().carga, status: "montando" },
        paradas: [parada("p1", "Cliente Um", [{ order_id: "o1", numero: 1, status: "na_carga" }])],
      }),
    );
    await screen.findByRole("button", { name: "Iniciar rota" });
    fireEvent.click(screen.getByTestId("alternar-mapa"));

    expect(screen.getByTestId("progresso-cabine")).toHaveTextContent("Carga 087 · Pronta para sair");
    expect(screen.getByRole("button", { name: "Abrir roteiro" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Iniciar rota" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ver roteiro" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /OpenStreetMap contributors/i })).toBeVisible();
  });

  it("expandido mantém Finalizar rota e Ver roteiro quando todas foram entregues", async () => {
    montar(
      rota({
        paradas: [
          parada("p1", "Cliente Um", [{ order_id: "o1", numero: 1, status: "entregue" }]),
          parada("p2", "Cliente Dois", [{ order_id: "o2", numero: 2, status: "entregue" }]),
        ],
      }),
    );
    await screen.findByRole("button", { name: "Finalizar rota" });
    fireEvent.click(screen.getByTestId("alternar-mapa"));

    expect(screen.getByTestId("progresso-cabine")).toHaveTextContent("Carga 087 · 2 de 2");
    expect(screen.getByRole("button", { name: "Finalizar rota" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ver roteiro" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /OpenStreetMap contributors/i })).toBeVisible();
  });

  it("expandido mantém a pílula de navegação/Encerrar e o aviso offline clicável", async () => {
    comGeolocalizacao(-25.23, -50.91);
    montar(rota());
    await screen.findByText("M. LACHOVICZ & CIA LTDA");
    await waitFor(() => expect(mapaMock.atual?.motorista).toEqual({ lat: -25.23, lng: -50.91 }));

    fireEvent.click(screen.getByRole("button", { name: /Navegar/ }));
    await waitFor(() => expect(mapaMock.atual?.navegacao).toEqual([[-50.97, -25.2]]));
    fireEvent.click(screen.getByTestId("alternar-mapa"));

    expect(screen.getByRole("button", { name: "Encerrar" })).toBeVisible();
    expect(screen.getByText("1,5 km")).toBeVisible();

    window.dispatchEvent(new Event("offline"));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Sem sinal/ })).toBeVisible(),
    );
    fireEvent.click(screen.getByRole("button", { name: /Sem sinal/ }));
    expect(await screen.findByTestId("sheet-sync")).toBeInTheDocument();
  });

  it("volta ao estado normal ao trocar de carga", async () => {
    const { rerender } = render(
      <ModoMotorista cargaId="carga-1" podeOperar imersivo aoMudar={() => undefined} />,
    );
    getMock.mockResolvedValue({ data: rota() });
    await screen.findByText("M. LACHOVICZ & CIA LTDA");
    fireEvent.click(screen.getByTestId("alternar-mapa"));
    expect(screen.getByTestId("alternar-mapa")).toHaveAttribute("aria-expanded", "true");

    rerender(<ModoMotorista cargaId="carga-2" podeOperar imersivo aoMudar={() => undefined} />);
    await waitFor(() =>
      expect(screen.getByTestId("alternar-mapa")).toHaveAttribute("aria-expanded", "false"),
    );
  });
});
