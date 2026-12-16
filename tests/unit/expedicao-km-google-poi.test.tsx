import fs from "node:fs";
import path from "node:path";

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getMock = vi.hoisted(() => vi.fn());
const mapaProps = vi.hoisted(() => ({ atual: null as Record<string, unknown> | null }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
}));
vi.mock("@/components/nexus-ui/forms/ConfirmacaoProvider", () => ({
  useConfirmar: () => vi.fn(async () => true),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({
  useTagDeIdioma: () => "pt-BR",
  useLocaleDeData: () => undefined,
}));
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: (...args: unknown[]) => getMock(...args),
    post: vi.fn(async () => ({ data: {} })),
    patch: vi.fn(async () => ({ data: {} })),
  },
}));
vi.mock("@/app/app/expedicao/[id]/_mapa-rota", () => ({
  MapaRota: (props: Record<string, unknown>) => {
    mapaProps.atual = props;
    return <div data-testid="mapa-mock" />;
  },
}));
vi.mock("@/components/nexus-ui/feedback/nexus-toast", () => ({
  nexusToast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

import { BancadaRota, rotuloDaFonte, type ParadaDaBancada } from "@/app/app/expedicao/[id]/_bancada-rota";
import { ModoMotorista } from "@/app/app/expedicao/[id]/_motorista";
import {
  FONTE_POI_GOOGLE,
  fonteAproximada,
  podeTentarDeNovo,
  rotuloAproximadoDaFonte,
  situacaoDoNumero,
} from "@/lib/rotas/entradas";

const LACHOVICZ = {
  chave: "seq1",
  destination_id: "dest-1",
  contact_id: "contato-1",
  cliente: "M. LACHOVICZ & CIA LTDA",
  fone: "(42) 99999-0000",
  endereco:
    "Rua Marginal, S/N, S/N, KM 264 DA ROD BR 373, S/N, LINHA RIO DOS PATOS, Prudentópolis/PR",
  logradouro: "KM 264 DA ROD BR 373",
  numero: "S/N",
  latitude: -25.2009,
  longitude: -50.9784,
  geo_status: "ok",
  geo_fonte: FONTE_POI_GOOGLE,
  campos_faltando: [],
  geo_motivo: null,
  geo_precisao_m: null,
  entrada: null,
  pedidos: [
    {
      shipment_order_id: "so-1",
      order_id: "o-1",
      numero: 101,
      total_cents: 12500,
      status: "em_rota",
    },
  ],
  itens: [],
  total_cents: 12500,
};

function rota(parada: Record<string, unknown>) {
  return {
    data: {
      carga: {
        id: "carga-teste",
        numero: 87,
        status: "em_rota",
        placa: "ABC1D23",
        veiculo_tipo: null,
        motorista_nome: "Motorista",
        origem_endereco: "Origem",
        origem_lat: -25.45,
        origem_lng: -50.65,
        retornar_origem: false,
        tempo_parada_min: 0,
        distancia_m: 12300,
        duracao_s: 1200,
        rota_geojson: null,
        rota_em: null,
        rota_versao: 1,
        rota_versao_confirmada: null,
        rota_confirmada_em: null,
        saida_prevista: null,
        started_at: null,
        finished_at: null,
      },
      paradas: [parada],
      ultima_posicao: null,
    },
  };
}

async function renderizarMotorista(parada: Record<string, unknown>) {
  getMock.mockReset();
  getMock.mockImplementation(async (url: string) => {
    if (url.includes("/shipments/carga-teste/rota")) return rota(parada);
    return { data: [] };
  });
  render(<ModoMotorista cargaId="carga-teste" podeOperar={false} aoMudar={() => undefined} />);
  const textos = await screen.findAllByText(String(parada.cliente));
  expect(textos.length).toBeGreaterThan(0);
}

function paradaDaBancada(extra: Partial<ParadaDaBancada>): ParadaDaBancada {
  return {
    chave: "p1",
    cliente: "M. LACHOVICZ & CIA LTDA",
    contact_id: "contato-1",
    endereco: "Rua Marginal, S/N, KM 264 DA ROD BR 373",
    fone: null,
    lat: -25.2009,
    lng: -50.9784,
    ordem: 1,
    estado: "pendente",
    precisao: "confirmada",
    pedidos: [{ order_id: "o1", numero: 101, total_cents: 12500, status: "em_rota" }],
    ...extra,
  };
}

function montarBancada(paradas: ParadaDaBancada[]) {
  render(
    <BancadaRota
      paradas={paradas}
      selecionada={paradas[0]?.chave ?? null}
      aoSelecionar={() => undefined}
      resumo={{
        total: paradas.length,
        semCoordenada: 0,
        aproximadas: 0,
        fonte: "ruas",
      }}
      mapa={<div data-testid="mapa-slot" />}
    />,
  );
}

beforeEach(() => {
  mapaProps.atual = null;
  localStorage.clear();
});
afterEach(cleanup);

describe("carga 087 — KM no logradouro e ponto confirmado do Google (Lachovicz)", () => {
  it("S/N + KM 264 + google:poi: não mostra 'sem número', nem rua aproximada, nem 'Tentar de novo'", async () => {
    expect(situacaoDoNumero("S/N", "KM 264 DA ROD BR 373")).toBe("km");
    expect(rotuloAproximadoDaFonte(FONTE_POI_GOOGLE)).toBeNull();
    expect(fonteAproximada(FONTE_POI_GOOGLE)).toBe(false);
    expect(
      podeTentarDeNovo({
        numero: LACHOVICZ.numero,
        logradouro: LACHOVICZ.logradouro,
        geo_status: LACHOVICZ.geo_status,
        geo_fonte: LACHOVICZ.geo_fonte,
        contact_id: LACHOVICZ.contact_id,
      }),
    ).toBe(false);

    await renderizarMotorista(LACHOVICZ);
    expect(screen.queryByText(/Endereço sem número/)).toBeNull();
    expect(screen.queryByText(/rua aproximada/i)).toBeNull();
    const paradas = mapaProps.atual?.paradas as Array<Record<string, unknown>>;
    expect(paradas[0]?.situacaoNumero).toBe("km");
    expect(paradas[0]?.semNumero).toBe(false);
  });

  it("sem KM no logradouro e com fonte aproximada: o aviso legítimo continua aparecendo", async () => {
    const semNumero = { ...LACHOVICZ, logradouro: "Rua das Flores", endereco: "Rua das Flores, S/N", geo_fonte: "nominatim:rua" };
    await renderizarMotorista(semNumero);
    expect(screen.getByText("Endereço sem número — o pino pode não ser a porta.")).toBeInTheDocument();
    expect(
      podeTentarDeNovo({
        numero: "S/N",
        endereco: "Rua das Flores, S/N",
        geo_status: "ok",
        geo_fonte: "nominatim:rua",
        contact_id: "contato-1",
      }),
    ).toBe(false);
    expect(rotuloAproximadoDaFonte("nominatim:rua")).toBe("(rua aproximada)");
  });

  it("número de casa normal não ganha aviso de sem número nem vira KM", async () => {
    const casa = { ...LACHOVICZ, numero: "120", logradouro: "Rua das Flores", endereco: "Rua das Flores, 120", geo_fonte: "nominatim:numero" };
    expect(situacaoDoNumero("120", "Rua das Flores")).toBe("casa");
    await renderizarMotorista(casa);
    expect(screen.queryByText(/Endereço sem número/)).toBeNull();
    const paradas = mapaProps.atual?.paradas as Array<Record<string, unknown>>;
    expect(paradas[0]?.situacaoNumero).toBe("casa");
    expect(paradas[0]?.semNumero).toBe(false);
  });

  it("fonte confirmada google:poi também não pede 'Tentar de novo' com número de casa", () => {
    expect(
      podeTentarDeNovo({
        numero: "120",
        endereco: "Rua das Flores, 120",
        geo_status: "ok",
        geo_fonte: FONTE_POI_GOOGLE,
        contact_id: "contato-1",
      }),
    ).toBe(false);
    expect(
      podeTentarDeNovo({
        numero: "120",
        endereco: "Rua das Flores, 120",
        geo_status: "pendente",
        geo_fonte: FONTE_POI_GOOGLE,
        contact_id: "contato-1",
      }),
    ).toBe(false);
  });

  it("BancadaRota mostra 'marco de km' para KM, mantém 'sem número' legítimo e rotula google:poi como Porta", () => {
    expect(rotuloDaFonte(FONTE_POI_GOOGLE)).toBe("Porta");
    expect(rotuloDaFonte("nominatim:rua")).toBe("Pino de rua");
    montarBancada([
      paradaDaBancada({
        chave: "km",
        cliente: "Lachovicz KM",
        situacaoNumero: "km",
        semNumero: false,
        geo_fonte: FONTE_POI_GOOGLE,
      }),
      paradaDaBancada({
        chave: "sem",
        cliente: "Sem número de verdade",
        endereco: "Rua das Flores, S/N",
        semNumero: true,
        situacaoNumero: "sem_numero",
        geo_fonte: "nominatim:rua",
      }),
    ]);
    expect(screen.getByText(/marco de km/)).toBeInTheDocument();
    expect(screen.getByText(/sem número no cadastro/)).toBeInTheDocument();
    expect(screen.queryByText(/Porta ·/)).toBeNull();
  });

  it("o roteirizador consome os helpers canônicos (sem cópia local da regra)", () => {
    const roteirizador = fs.readFileSync(
      path.resolve(process.cwd(), "app/app/expedicao/[id]/_roteirizador.tsx"),
      "utf8",
    );
    expect(roteirizador).toContain("rotuloAproximadoDaFonte(paradaDaVez.geo_fonte)");
    expect(roteirizador).toContain("podeTentarDeNovo(paradaDaVez)");
    expect(roteirizador).not.toContain("APROXIMADO_POR_FONTE");
  });
});
