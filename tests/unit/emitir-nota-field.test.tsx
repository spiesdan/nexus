/**
 * EmitirNota — contrato do Field/erro de campo (F1 / D1-11) e do
 * SegmentedControl (D1-21) na emissão fiscal.
 */
import fs from "node:fs";
import path from "node:path";

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  del: vi.fn(),
  push: vi.fn(),
  refresh: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

vi.mock("@/lib/api/client", () => ({
  apiClient: { get: mocks.get, post: mocks.post, patch: mocks.patch, delete: mocks.del },
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useTagDeIdioma: () => "pt-BR" }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/components/nexus-ui/feedback/nexus-toast", () => ({ nexusToast: mocks.toast }));
vi.mock("@/components/nexus-ui/forms/ConfirmacaoProvider", () => ({
  useConfirmar: () => async () => true,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, refresh: mocks.refresh }),
}));
vi.mock("@/app/app/pedidos/novo/_cliente", () => ({
  CustomerSelector: () => <input aria-label="Cliente" readOnly value="" />,
}));
vi.mock("@/app/app/pedidos/novo/_produtos", () => ({
  ProductSearch: ({ aoAdicionar }: { aoAdicionar: (p: unknown, q: number) => void }) => (
    <button
      type="button"
      onClick={() =>
        aoAdicionar(
          {
            id: "22222222-2222-4222-8222-222222222222",
            nome: "Pão francês",
            codigo: "PAO-1",
            unidade: "UN",
            ncm: "19059090",
            preco_cents: 0,
          },
          1,
        )
      }
    >
      adicionar produto
    </button>
  ),
}));

import { EmitirNota } from "@/app/app/notas/_components/EmitirNota";
import type { ConfigFiscalSalva } from "@/lib/schemas/fiscal";

const CONFIG: ConfigFiscalSalva = {
  serie: "1",
  natureza_operacao: "Venda",
  cfop_padrao: "5102",
  emitente_documento: "27493187000169",
  ie: "123456",
  crt: "1",
  logradouro: "Rua da Empresa",
  numero_end: "9",
  bairro: "Centro",
  municipio: "Mafra",
  codigo_municipio: "4209102",
  uf: "SC",
  cep: "89300000",
  ambiente: "homologacao",
  provedor: "fake",
  certificado_path: "/tmp/fake.pfx",
};

const TEXTOS = new Proxy({} as ComponentProps<typeof EmitirNota>["textos"], {
  get: (_alvo, prop) => String(prop),
});

beforeEach(() => {
  mocks.get.mockResolvedValue({ data: [] });
  mocks.post.mockReset();
});
afterEach(cleanup);

describe("EmitirNota — D1-11 e D1-21", () => {
  it("modo Pedido/Avulsa usa SegmentedControl com aria-pressed e o select de pedido usa NativeSelect", async () => {
    render(<EmitirNota faturados={[]} configInicial={CONFIG} textos={TEXTOS} />);
    const grupo = screen.getByRole("group", { name: "Tipo de emissão" });
    expect(grupo).toBeInTheDocument();
    const pedido = screen.getByRole("button", { name: "NF-e de pedido" });
    const avulsa = screen.getByRole("button", { name: "NF-e de venda avulsa" });
    expect(pedido).toHaveAttribute("aria-pressed", "true");
    expect(avulsa).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(avulsa);
    await waitFor(() => expect(avulsa).toHaveAttribute("aria-pressed", "true"));
    expect(pedido).toHaveAttribute("aria-pressed", "false");
  });

  it("erro local do item (preço vazio) é associado ao input e anunciado em região viva", async () => {
    render(<EmitirNota faturados={[]} configInicial={CONFIG} textos={TEXTOS} />);
    fireEvent.click(screen.getByRole("button", { name: "NF-e de venda avulsa" }));
    fireEvent.click(await screen.findByRole("button", { name: "adicionar produto" }));

    const preco = await screen.findByLabelText("Preço unitário (R$)");
    await waitFor(() => expect(preco).toHaveAttribute("aria-invalid", "true"));
    const erro = document.getElementById("nfe-item-sem-preco-0");
    expect(erro).toHaveAttribute("role", "alert");
    expect(preco.getAttribute("aria-describedby")).toBe("nfe-item-sem-preco-0");
    expect(erro?.textContent).toContain("Informe o preço de venda");

    // Ao corrigir o preço, o erro some e o campo deixa de estar inválido.
    fireEvent.change(preco, { target: { value: "10" } });
    await waitFor(() => expect(preco).not.toHaveAttribute("aria-invalid"));
    expect(document.getElementById("nfe-item-sem-preco-0")).toBeNull();
  });

  it("os dois <details> têm summary estático com alvo mínimo de 44 px", () => {
    // Os <details> só aparecem com pedido escolhido; o contrato de alvo é
    // verificado na fonte do componente (mesma classe nos dois <summary>).
    const fonte = fs.readFileSync(
      path.join(process.cwd(), "app/app/notas/_components/EmitirNota.tsx"),
      "utf8",
    );
    const summaries = fonte.match(/<summary className="[^"]+"/g) ?? [];
    expect(summaries.length).toBe(2);
    summaries.forEach((s) => expect(s).toContain("min-h-11"));
  });
});
