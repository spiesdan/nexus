import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

import { Input } from "@/components/ui/input";
import {
  Field,
  FormErrorSummary,
  focusFirstInvalidField,
} from "@/components/ui/field";

afterEach(cleanup);

describe("Field (F1 / D1-11) — erro programático, resumo e foco", () => {
  it("liga ajuda e erro por aria-describedby, marca aria-invalid e anuncia o erro", () => {
    render(
      <Field id="email" label="Email" description="Use seu email de acesso." error="Email inválido" required>
        {(control) => <Input type="email" {...control} />}
      </Field>,
    );
    const input = screen.getByRole("textbox", { name: /Email/ });
    expect(input).toHaveAttribute("id", "email");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAttribute("aria-describedby", "email-description email-error");
    expect(input).toHaveAttribute("aria-required", "true");
    const desc = document.getElementById("email-description");
    expect(desc?.textContent).toContain("Use seu email");
    const erro = document.getElementById("email-error");
    expect(erro).toHaveAttribute("role", "alert");
    expect(erro?.textContent).toBe("Email inválido");
  });

  it("sem erro não marca aria-invalid nem aponta id de erro", () => {
    render(
      <Field id="nome" label="Nome">
        <Input />
      </Field>,
    );
    const input = screen.getByRole("textbox", { name: "Nome" });
    expect(input).not.toHaveAttribute("aria-invalid");
    expect(input).not.toHaveAttribute("aria-describedby");
  });

  it("FormErrorSummary lista os erros e o clique leva o foco ao campo", async () => {
    render(
      <>
        <Input id="email" aria-invalid="true" aria-label="Email" />
        <Input id="senha" aria-invalid="true" aria-label="Senha" />
        <FormErrorSummary
          errors={[
            { id: "email", label: "Email", message: "Obrigatório" },
            { id: "senha", label: "Senha", message: "Curta" },
          ]}
        />
      </>,
    );
    const resumo = screen.getByRole("alert");
    expect(resumo).toHaveTextContent("Email: Obrigatório");
    expect(resumo).toHaveTextContent("Senha: Curta");
    await userEvent.click(screen.getByRole("button", { name: "Senha: Curta" }));
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Senha" }));
  });

  it("focusFirstInvalidField foca o primeiro aria-invalid do formulário", () => {
    const { container } = render(
      <form>
        <Input aria-label="Ok" />
        <Input aria-label="Primeiro inválido" aria-invalid="true" />
        <Input aria-label="Segundo inválido" aria-invalid="true" />
      </form>,
    );
    const form = container.querySelector("form");
    expect(focusFirstInvalidField(form)).toBe(true);
    expect(document.activeElement).toBe(
      screen.getByRole("textbox", { name: "Primeiro inválido" }),
    );
  });
});
