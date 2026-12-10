import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as HookModule from "@/hooks/settings/useRelatorioDiario";

const consultaMock = vi.fn();
const salvarMock = vi.fn();

vi.mock("@/hooks/settings/useRelatorioDiario", async () => {
  const actual = await vi.importActual<typeof HookModule>(
    "@/hooks/settings/useRelatorioDiario",
  );
  return {
    ...actual,
    useRelatorioDiario: () => consultaMock(),
    useSalvarRelatorioDiario: () => ({
      mutateAsync: salvarMock,
      isPending: false,
    }),
  };
});

import { RelatorioDiarioCard } from "@/app/app/settings/relatorios/_card";
import { ApiError } from "@/lib/api/types";

function wrap(ui: React.ReactNode) {
  return <QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>;
}

function montar(config?: unknown) {
  consultaMock.mockReturnValue({
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
    data: config,
  });
  return render(wrap(<RelatorioDiarioCard fuso="America/Sao_Paulo" />));
}

describe("RelatorioDiarioCard", () => {
  beforeEach(() => {
    consultaMock.mockReset();
    salvarMock.mockReset();
    salvarMock.mockResolvedValue({ data: { ativo: true } });
  });

  it("mostra carregamento em vez de tela vazia", () => {
    consultaMock.mockReturnValue({ isLoading: true, isError: false, refetch: vi.fn(), data: undefined });
    render(wrap(<RelatorioDiarioCard fuso={null} />));
    expect(screen.getByText(/carregando o relatório diário/i)).toBeInTheDocument();
  });

  it("mostra erro com tentar de novo", () => {
    consultaMock.mockReturnValue({ isLoading: false, isError: true, refetch: vi.fn(), data: undefined });
    render(wrap(<RelatorioDiarioCard fuso={null} />));
    expect(screen.getByText(/não foi possível ler o relatório diário/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /tentar novamente/i })).toBeInTheDocument();
  });

  it("sem configuração, explica que ninguém recebe e oferece configurar", () => {
    montar({ ativo: false, telefone: null, nome: null });
    expect(screen.getByText("Desligado")).toBeInTheDocument();
    expect(screen.getByText(/nenhum número configurado/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /configurar quem recebe/i })).toBeInTheDocument();
  });

  it("ligado, mostra o número mascarado do servidor, o nome e as 18:00", () => {
    montar({ ativo: true, telefone: "+551199999****", nome: "Bill" });
    expect(screen.getByText("Ligado")).toBeInTheDocument();
    expect(screen.getByText("Bill")).toBeInTheDocument();
    expect(screen.getByText("+551199999****")).toBeInTheDocument();
    expect(screen.getByText(/todo dia às 18:00 \(America\/Sao_Paulo\)/i)).toBeInTheDocument();
  });

  it("desligar chama o PATCH só com ativo, sem exigir o telefone inteiro", async () => {
    montar({ ativo: true, telefone: "+551199999****", nome: "Bill" });
    fireEvent.click(screen.getByRole("switch", { name: /ligar relatório diário/i }));
    expect(salvarMock).toHaveBeenCalledWith({ ativo: false });
  });

  it("ligar sem telefone configurado abre o formulário e não chama o PATCH", () => {
    montar({ ativo: false, telefone: null, nome: null });
    fireEvent.click(screen.getByRole("switch", { name: /ligar relatório diário/i }));

    expect(salvarMock).not.toHaveBeenCalled();
    expect(screen.getByTestId("form-relatorio-diario")).toBeInTheDocument();
    expect(screen.getByText(/informe o telefone de quem recebe/i)).toBeInTheDocument();
  });

  it("409 ao ligar mostra o telefone como obrigatório, não erro genérico", async () => {
    montar({ ativo: false, telefone: "+551199999****", nome: "Bill" });
    salvarMock.mockRejectedValueOnce(
      new ApiError(409, "relatorio_diario_sem_telefone", undefined, "req-teste"),
    );

    fireEvent.click(screen.getByRole("switch", { name: /ligar relatório diário/i }));

    expect(salvarMock).toHaveBeenCalledWith({ ativo: true });
    expect(await screen.findByTestId("form-relatorio-diario")).toBeInTheDocument();
    expect(screen.getByText(/informe o telefone de quem recebe/i)).toBeInTheDocument();
  });

  it("editar o nome não reexibe o telefone e salva sem reenviá-lo", async () => {
    montar({ ativo: true, telefone: "+551199999****", nome: "Bill" });
    fireEvent.click(screen.getByRole("button", { name: /editar quem recebe/i }));

    const nome = screen.getByLabelText(/quem recebe/i) as HTMLInputElement;
    const telefone = screen.getByLabelText(/telefone do whatsapp/i) as HTMLInputElement;
    expect(nome.value).toBe("Bill");
    expect(telefone.value).toBe("");

    fireEvent.change(nome, { target: { value: "William" } });
    fireEvent.click(screen.getByRole("button", { name: /^salvar$/i }));

    expect(salvarMock).toHaveBeenCalledWith({ ativo: true, nome: "William" });
  });

  it("erro de validação do servidor em fieldErrors aparece no campo certo", async () => {
    montar({ ativo: false, telefone: null, nome: null });
    fireEvent.click(screen.getByRole("button", { name: /configurar quem recebe/i }));
    fireEvent.change(screen.getByLabelText(/quem recebe/i), { target: { value: "Bill" } });
    fireEvent.change(screen.getByLabelText(/telefone do whatsapp/i), {
      target: { value: "47996751010" },
    });
    salvarMock.mockRejectedValueOnce(
      new ApiError(
        422,
        "validation_error",
        { fieldErrors: { telefone: ["Telefone inválido no servidor."] } },
        "req-teste",
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: /^salvar$/i }));

    expect(await screen.findByText("Telefone inválido no servidor.")).toBeInTheDocument();
  });

  it("telefone inválido não chama o PATCH e aparece como erro de campo", () => {
    montar({ ativo: false, telefone: null, nome: null });
    fireEvent.click(screen.getByRole("button", { name: /configurar quem recebe/i }));
    fireEvent.change(screen.getByLabelText(/quem recebe/i), { target: { value: "Bill" } });
    fireEvent.change(screen.getByLabelText(/telefone do whatsapp/i), {
      target: { value: "123" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^salvar$/i }));

    expect(salvarMock).not.toHaveBeenCalled();
    expect(screen.getByText(/telefone inválido/i)).toBeInTheDocument();
  });
});
