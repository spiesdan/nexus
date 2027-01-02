/**
 * EXPEDIÇÃO — ERRO ≠ VAZIO (D1-05).
 *
 * A tela afirmava "Nenhuma carga ainda" quando qualquer uma das quatro
 * consultas do servidor falhava (data nulo). Este teste monta o componente
 * real e trava os quatro estados distintos: carregando (esqueleto da rota),
 * vazio real com CTA, erro com retry e offline com último dado.
 */
import fs from "node:fs";
import path from "node:path";

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { SituacaoDaExpedicao } from "@/lib/expedicao/situacao-da-expedicao";
import type { Carga } from "@/lib/schemas/expedicao";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("@/lib/api/client", () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
vi.mock("@/components/nexus-ui/forms/ConfirmacaoProvider", () => ({
  useConfirmar: () => vi.fn(),
}));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/components/nexus-ui/feedback/nexus-toast", () => ({
  nexusToast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("@/lib/entregas/outbox", () => ({ carregarOutbox: () => [] }));
const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh }),
}));

import { ExpedicaoClient } from "@/app/app/expedicao/_client";
import ExpedicaoLoading from "@/app/app/expedicao/loading";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  refresh.mockClear();
});

type Textos = ComponentProps<typeof ExpedicaoClient>["textos"];

const TEXTOS: Textos = {
  titulo: "Expedição",
  subtitulo: "Cargas do transporte próprio e pedidos aguardando embarque.",
  nova: "Nova carga",
  cargas: "Cargas",
  vazias: "Nenhuma carga ainda",
  embarcaveis: "Aguardando embarque",
  verRomaneio: "Romaneio (PDF)",
  frota: "Frota",
  novoConsole: "Novo console",
};

const SITUACAO_VAZIA: SituacaoDaExpedicao = {
  cargas: { naRua: 0, montando: 0, concluidas: 0 },
  pedidos: { naRua: 0, montando: 0, concluidas: 0, aguardando: 0 },
  valorAguardandoCents: 0,
  totalDePedidos: 0,
  situacaoPorPedido: {},
};

const CARGA_EM_ROTA: Carga = {
  id: "11111111-1111-4111-8111-111111111111",
  numero: 42,
  placa: "ABC1D23",
  veiculo_tipo: "VUC",
  motorista_nome: "Motorista Exemplo",
  status: "em_rota",
  created_at: "2026-12-01T10:00:00.000Z",
  updated_at: "2026-12-01T10:00:00.000Z",
};

function renderizar(props: Partial<ComponentProps<typeof ExpedicaoClient>> = {}) {
  return render(
    <ExpedicaoClient
      inicial={[]}
      situacao={SITUACAO_VAZIA}
      excecoes={[]}
      progresso={{}}
      podeCriar
      textos={TEXTOS}
      {...props}
    />,
  );
}

describe("Expedição — erro, vazio, offline e carregando", () => {
  it("erro de consulta renderiza estado de erro com retry e NUNCA o vazio", () => {
    renderizar({ erroInicial: true, causaSegura: "PGRST301" });

    const alerta = screen.getByRole("alert");
    expect(alerta).toHaveTextContent("Não foi possível carregar a expedição");
    expect(alerta).toHaveTextContent("PGRST301");
    expect(screen.queryByText("Nenhuma carga ainda")).toBeNull();
    expect(screen.queryByText("Nenhuma carga neste filtro.")).toBeNull();
    expect(screen.queryByText("Nenhuma carga encontrada com esse termo.")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("vazio real (online e sem erro) mostra o CTA Nova carga uma única vez (cabeçalho)", () => {
    renderizar();

    expect(screen.getByText("Nenhuma carga ainda")).toBeTruthy();
    // O CTA já vive no cabeçalho; o estado vazio não duplica o link (os e2e
    // localizam "Nova carga" por role=link em modo estrito).
    const links = screen.getAllByRole("link", { name: "Nova carga" });
    expect(links).toHaveLength(1);
    expect(links[0]?.getAttribute("href")).toBe("/app/expedicao/nova");
  });

  it("botão Novo console ausente sem href resolvido no servidor", () => {
    renderizar();
    expect(screen.queryByRole("link", { name: "Novo console" })).toBeNull();

    cleanup();
    renderizar({ novoConsoleHref: null });
    expect(screen.queryByRole("link", { name: "Novo console" })).toBeNull();
  });

  it("botão Novo console aponta para a URL da zona resolvida no servidor, na mesma aba", () => {
    const zona = "https://zona-expedicao.exemplo.test";
    renderizar({ novoConsoleHref: zona, podeCriar: false });

    const link = screen.getByRole("link", { name: "Novo console" });
    expect(link.getAttribute("href")).toBe(zona);
    expect(link.getAttribute("target")).toBeNull();
    expect(link.getAttribute("data-testid")).toBe("expedicao-novo-console");
    expect(screen.queryByRole("link", { name: "Nova carga" })).toBeNull();
  });

  it("botão Novo console some no modo entregador (cabeçalho do motorista)", () => {
    renderizar({ novoConsoleHref: "https://zona-expedicao.exemplo.test", motorista: true });
    expect(screen.queryByRole("link", { name: "Novo console" })).toBeNull();
  });

  it("sem permissão de criar, o vazio não oferece CTA de Nova carga", () => {
    renderizar({ podeCriar: false });

    expect(screen.getByText("Nenhuma carga ainda")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Nova carga" })).toBeNull();
  });

  it("offline com último dado mostra o aviso, mantém a fila e revalida ao voltar a rede", () => {
    const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    renderizar({ inicial: [CARGA_EM_ROTA] });

    const aviso = screen.getByRole("alert");
    expect(aviso).toHaveTextContent("Sem conexão");
    expect(screen.getByText("042")).toBeTruthy();
    expect(screen.queryByText("Nenhuma carga ainda")).toBeNull();

    onLine.mockReturnValue(true);
    act(() => {
      window.dispatchEvent(new Event("online"));
    });

    expect(screen.queryByRole("alert")).toBeNull();
    expect(refresh).toHaveBeenCalled();
  });

  it("offline sem dado não afirma que não há cargas", () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    renderizar();

    expect(screen.getByRole("alert")).toHaveTextContent("Sem conexão");
    expect(screen.getByTestId("expedicao-offline-sem-dados")).toBeTruthy();
    expect(screen.queryByText("Nenhuma carga ainda")).toBeNull();
  });

  it("entregador com erro vê erro com retry, não 'Nada na rua agora.'", () => {
    renderizar({ motorista: true, erroInicial: true });

    const alerta = screen.getByRole("alert");
    expect(alerta).toHaveTextContent("Não foi possível carregar as entregas");
    expect(screen.queryByText("Nada na rua agora.")).toBeNull();
    expect(screen.queryByText("Nenhuma carga liberada agora.")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("carregando tem esqueleto próprio com a forma da tela", () => {
    render(<ExpedicaoLoading />);

    const esqueleto = screen.getByTestId("expedicao-loading");
    expect(esqueleto).toHaveAttribute("aria-busy", "true");
    expect(esqueleto.querySelectorAll(".animate-pulse").length).toBeGreaterThan(4);
  });

  it("a página propaga o error das quatro consultas ao cliente", () => {
    const pagina = fs.readFileSync(
      path.resolve(__dirname, "../../app/app/expedicao/page.tsx"),
      "utf8",
    );
    for (const campo of ["erroCargas", "erroFila", "erroResumo", "erroAvisos"]) {
      expect(pagina).toContain(`error: ${campo}`);
    }
    expect(pagina).toContain('logger.error("expedicao: falha ao carregar dados da tela"');
    expect(pagina).toContain("erroInicial={erroInicial}");
    expect(pagina).toContain("causaSegura={causaSegura}");
  });
});
