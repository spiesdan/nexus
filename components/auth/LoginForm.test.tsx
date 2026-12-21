import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const signIn = vi.hoisted(() => vi.fn());
const replace = vi.hoisted(() => vi.fn());

vi.mock("@/app/actions/auth/signInWithPassword", () => ({
  signInWithPassword: (...args: unknown[]) => signIn(...args),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

import { LoginForm } from "@/components/auth/LoginForm";

beforeEach(() => {
  signIn.mockReset();
  replace.mockReset();
});
afterEach(cleanup);

describe("LoginForm (F1 / D1-11) — erro de campo associado, resumo e foco", () => {
  it("submit vazio: aria-invalid + aria-describedby + role=alert, resumo e foco no primeiro inválido", async () => {
    const { container } = render(<LoginForm />);
    const email = screen.getByRole("textbox", { name: /Email/ });
    await userEvent.click(screen.getByRole("button", { name: "Entrar" }));

    await waitFor(() => expect(email).toHaveAttribute("aria-invalid", "true"));
    const erroEmail = document.getElementById("email-error");
    expect(erroEmail).toHaveAttribute("role", "alert");
    expect(email.getAttribute("aria-describedby")).toBe("email-error");
    const senha = screen.getByLabelText(/Senha/);
    expect(senha).toHaveAttribute("aria-invalid", "true");
    expect(senha.getAttribute("aria-describedby")).toBe("password-error");

    const resumo = document.getElementById("form-error-summary");
    expect(resumo).toHaveAttribute("role", "alert");
    expect(resumo?.textContent).toContain("Email:");
    expect(resumo?.textContent).toContain("Senha:");
    expect(container.querySelectorAll('[aria-invalid="true"]')).toHaveLength(2);
    await waitFor(() => expect(document.activeElement).toBe(email));
  });

  it("erro de servidor cai no mesmo contrato de região viva e o botão volta ao estado clicável", async () => {
    signIn.mockResolvedValue({ error: "invalid_credentials" });
    render(<LoginForm />);
    await userEvent.type(screen.getByRole("textbox", { name: /Email/ }), "pessoa@exemplo.com");
    await userEvent.type(screen.getByLabelText(/Senha/), "senha-segura-123");
    await userEvent.click(screen.getByRole("button", { name: "Entrar" }));

    const alerta = await screen.findByRole("alert");
    expect(alerta).toHaveTextContent("Email ou senha incorretos.");
    await waitFor(() => {
      const botao = screen.getByRole("button", { name: "Entrar" });
      expect(botao).not.toHaveAttribute("aria-busy", "true");
      expect(botao).toBeEnabled();
    });
    expect(signIn).toHaveBeenCalledTimes(1);
  });
});
