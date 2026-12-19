/**
 * C1-F — “Meus horários” self-service (D1-04).
 *
 * O cartão do membro agent+ não-manager edita só a PRÓPRIA jornada, com
 * PATCH apenas de `{ schedule: { timezone, windows } }`, sem capacity nem
 * is_available. Manager continua com o roster; viewer continua sem editor.
 */
import * as React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const estado = {
  attendants: [] as unknown[],
  isLoading: false,
  isError: false,
  mutate: vi.fn(),
  isPending: false,
  papel: "agent" as "agent" | "manager" | "admin" | "viewer",
};

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));

vi.mock("@/hooks/team/useAttendants", () => ({
  useAttendants: () => ({
    data: { data: estado.attendants },
    isLoading: estado.isLoading,
    isError: estado.isError,
  }),
  useUpdateAvailability: () => ({ mutate: estado.mutate, isPending: estado.isPending }),
}));

const ANA = "11111111-1111-4111-8111-111111111111";
const BRUNO = "99999999-9999-4999-8999-999999999999";

function semJornada(userId: string, nome: string) {
  return {
    user_id: userId,
    role: "agent",
    name: nome,
    email: null,
    is_available: true,
    capacity: 5,
    schedule: { timezone: "America/Sao_Paulo", windows: [] },
    last_heartbeat_at: null,
    updated_at: null,
    current_load: 2,
  };
}

const authMocks = vi.hoisted(() => ({ requireAuth: vi.fn(), resolveActiveOrg: vi.fn() }));
const componenteMocks = vi.hoisted(() => ({
  TeamMembersClient: () => React.createElement("div", { "data-testid": "membros" }),
  AttendantsClient: () => React.createElement("div", { "data-testid": "roster-manager" }),
}));

vi.mock("@/lib/auth/server", () => ({
  requireAuth: (...args: unknown[]) => authMocks.requireAuth(...args),
  resolveActiveOrg: (...args: unknown[]) => authMocks.resolveActiveOrg(...args),
}));
vi.mock("@/lib/i18n/dicionario", () => ({ traduzir: (texto: string) => texto }));
vi.mock("@/app/app/team/_components/TeamMembersClient", () => ({
  TeamMembersClient: componenteMocks.TeamMembersClient,
}));
vi.mock("@/app/app/team/_components/AttendantsClient", () => ({
  AttendantsClient: componenteMocks.AttendantsClient,
}));

import { MeusHorariosClient } from "@/app/app/team/_components/MeusHorariosClient";

beforeEach(() => {
  estado.mutate.mockReset();
  estado.attendants = [];
  estado.isLoading = false;
  estado.isError = false;
  estado.isPending = false;
});

afterEach(cleanup);

describe("Meus horários — cartão self-service", () => {
  it("mostra o resumo da própria jornada e só o próprio nome, sem capacity/is_available", () => {
    estado.attendants = [
      {
        ...semJornada(ANA, "Ana Exemplo"),
        schedule: {
          timezone: "America/Sao_Paulo",
          windows: [{ dow: 1, start: "08:00", end: "18:00" }],
        },
      },
      { ...semJornada(BRUNO, "Bruno Exemplo"), email: "bruno@example.com" },
    ];

    render(<MeusHorariosClient userId={ANA} />);

    expect(screen.getByText("Meus horários")).toBeTruthy();
    expect(screen.getByTestId("meus-horarios-resumo").textContent).toBe("Seg 08:00–18:00");
    expect(screen.getByRole("button", { name: /Editar horário/ })).toBeTruthy();
    expect(screen.queryByText("Bruno Exemplo")).toBeNull();
    expect(screen.queryByText(/Capacidade|Carga|Disponível/)).toBeNull();
  });

  it("sem janelas publicadas, o resumo diz Não publicado", () => {
    estado.attendants = [semJornada(ANA, "Ana Exemplo")];

    render(<MeusHorariosClient userId={ANA} />);
    expect(screen.getByTestId("meus-horarios-resumo").textContent).toBe("Não publicado");
  });

  it("Salvar envia PATCH somente com { schedule: { timezone, windows } }", () => {
    estado.attendants = [semJornada(ANA, "Ana Exemplo")];

    render(<MeusHorariosClient userId={ANA} />);
    fireEvent.click(screen.getByRole("button", { name: /Editar horário/ }));
    expect(screen.getByText("Horário de Ana Exemplo")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Adicionar janela/ }));
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));

    expect(estado.mutate).toHaveBeenCalledTimes(1);
    const [vars, opcoes] = estado.mutate.mock.calls[0] as [
      { userId: string; patch: Record<string, unknown> },
      { onSuccess?: () => void },
    ];
    expect(vars).toEqual({
      userId: ANA,
      patch: {
        schedule: {
          timezone: "America/Sao_Paulo",
          windows: [{ dow: 1, start: "08:00", end: "18:00" }],
        },
      },
    });
    expect(Object.keys(vars.patch)).toEqual(["schedule"]);
    expect(vars.patch).not.toHaveProperty("capacity");
    expect(vars.patch).not.toHaveProperty("is_available");
    expect(typeof opcoes.onSuccess).toBe("function");

    // Só fecha depois do sucesso da mutação.
    expect(screen.getByText("Horário de Ana Exemplo")).toBeTruthy();
    opcoes.onSuccess?.();
    waitFor(() => expect(screen.queryByText("Horário de Ana Exemplo")).toBeNull());
  });

  it("Cancelar fecha o editor sem chamar a API", () => {
    estado.attendants = [semJornada(ANA, "Ana Exemplo")];

    render(<MeusHorariosClient userId={ANA} />);
    fireEvent.click(screen.getByRole("button", { name: /Editar horário/ }));
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));

    expect(estado.mutate).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("com mutação pendente, Salvar fica desabilitado", () => {
    estado.attendants = [semJornada(ANA, "Ana Exemplo")];
    estado.isPending = true;

    render(<MeusHorariosClient userId={ANA} />);
    fireEvent.click(screen.getByRole("button", { name: /Editar horário/ }));
    expect((screen.getByRole("button", { name: "Salvar" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("erro de leitura mostra alerta, não o resumo vazio", () => {
    estado.isError = true;

    render(<MeusHorariosClient userId={ANA} />);
    expect(screen.getByRole("alert").textContent).toContain("Erro ao carregar meus horários.");
    expect(screen.queryByTestId("meus-horarios-resumo")).toBeNull();
  });
});

describe("Equipe › Atendimento — quem vê o quê", () => {
  const requireAuth = authMocks.requireAuth;
  const resolveActiveOrg = authMocks.resolveActiveOrg;

  async function renderizarPagina(papel: string) {
    const { default: TeamPage } = await import("@/app/app/team/page");
    requireAuth.mockResolvedValue({ id: ANA, idioma: "pt-BR", is_platform_admin: false });
    resolveActiveOrg.mockResolvedValue({ orgId: "org-1", role: papel });
    const elemento = await TeamPage({ searchParams: Promise.resolve({ aba: "atendimento" }) });
    return render(elemento);
  }

  beforeEach(() => {
    estado.attendants = [semJornada(ANA, "Ana Exemplo")];
    estado.mutate.mockReset();
    requireAuth.mockReset();
    resolveActiveOrg.mockReset();
  });

  it("manager vê o roster com edição da equipe", async () => {
    await renderizarPagina("manager");
    expect(screen.getByTestId("roster-manager")).toBeTruthy();
    expect(screen.queryByTestId("meus-horarios")).toBeNull();
  });

  it("agent não-manager vê ‘Meus horários’ e NÃO o roster", async () => {
    await renderizarPagina("agent");
    expect(screen.getByTestId("meus-horarios")).toBeTruthy();
    expect(screen.queryByTestId("roster-manager")).toBeNull();
    expect(screen.queryByText(/Capacidade|Carga|Disponível/)).toBeNull();
  });

  it("viewer continua com o aviso, sem editor nem roster", async () => {
    await renderizarPagina("viewer");
    expect(screen.queryByTestId("meus-horarios")).toBeNull();
    expect(screen.queryByTestId("roster-manager")).toBeNull();
    expect(
      screen.getByText(
        "Só gerentes e administradores editam os horários de atendimento da equipe. Para publicar os seus, peça a um gerente que abra esta aba e use o botão “Editar horário” ao lado do seu nome.",
      ),
    ).toBeTruthy();
  });
});
