/**
 * O FILTRO DE CIDADE NA TELA DE CLIENTES — posição, consulta e remoção.
 *
 * O servidor tem teste próprio (handler: `ilike` + organização; rota de
 * cidades). Este mede a LIGAÇÃO, que é onde o defeito costuma morar:
 *
 *  1. o seletor existe com `id="filtro-cidade"` e fica IMEDIATAMENTE depois do
 *     Tag (a ordem foi pedida; um seletor no fim da barra é outra tela);
 *  2. escolher a cidade entra na consulta como `cidade` (não como `search`);
 *  3. o chip aparece com o nome e removê-lo volta a lista sem cidade;
 *  4. "Limpar filtros" também limpa a cidade (era o esquecimento clássico:
 *     limpar tudo menos o filtro novo).
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Contact } from "@/lib/types/contacts";

const useContactList = vi.fn();
const navigation = vi.hoisted(() => ({ params: new URLSearchParams() }));

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({
    user: { is_platform_admin: false },
    activeOrg: { role: "manager" },
  }),
}));
vi.mock("@/hooks/contacts/useContactList", () => ({ useContactList: (...a: unknown[]) => useContactList(...a) }));
vi.mock("@/hooks/contacts/useContactCities", () => ({
  useContactCities: () => ({
    data: [
      {
        nome: "Ribeirão Preto",
        uf: "SP",
        rotulo: "Ribeirão Preto/SP",
        variantes: ["Ribeirão Preto", "RIBEIRAO PRETO"],
      },
      {
        nome: "São Paulo",
        uf: "SP",
        rotulo: "São Paulo/SP",
        variantes: ["São Paulo", "SAO PAULO", "sao paulo"],
      },
    ],
  }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => navigation.params,
}));

import { ContactsListClient } from "@/app/app/contacts/_client";

const CONTATO = {
  id: "c1",
  display_name: "Cliente Um",
  name: "Cliente Um",
  email: null,
  phone_number: null,
  cidade: "Ribeirão Preto",
  uf: "SP",
  tags: [] as string[],
  last_activity_at: null,
  is_anonymized: false,
  is_blocked: false,
  conversa: undefined,
} as unknown as Contact;

function paginacaoComContatos(contatos: Contact[]) {
  return {
    data: { pages: [{ data: contatos }] },
    isLoading: false,
    isError: false,
    fetchNextPage: vi.fn(),
    hasNextPage: false,
    isFetchingNextPage: false,
  };
}

function paramsDaUrl(): URLSearchParams {
  return new URLSearchParams(window.location.search);
}

function abrirComQuery(query: string) {
  navigation.params = new URLSearchParams(query);
  window.history.replaceState(null, "", `/app/contacts${query ? `?${query}` : ""}`);
}

function renderizar() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ContactsListClient />
    </QueryClientProvider>,
  );
}

function paginacaoVazia() {
  return {
    data: { pages: [{ data: [] }] },
    isLoading: false,
    isError: false,
    fetchNextPage: vi.fn(),
    hasNextPage: false,
    isFetchingNextPage: false,
  };
}

beforeEach(() => {
  abrirComQuery("");
});

afterEach(() => {
  cleanup();
  useContactList.mockReset();
});

describe("Clientes — filtro por cidade", () => {
  it("renderiza o seletor imediatamente depois do Tag", () => {
    useContactList.mockReturnValue(paginacaoVazia());
    renderizar();

    const tag = document.getElementById("filtro-tag");
    const cidade = document.getElementById("filtro-cidade");
    expect(tag).not.toBeNull();
    expect(cidade).not.toBeNull();
    // O próximo controle da barra depois do Tag é o Cidade.
    const depoisDoTag = tag!.compareDocumentPosition(cidade!);
    // compareDocumentPosition: DOCUMENT_POSITION_FOLLOWING = 4.
    expect(depoisDoTag & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const selects = Array.from(document.querySelectorAll("select"));
    expect(selects.indexOf(tag as HTMLSelectElement)).toBe(
      selects.indexOf(cidade as HTMLSelectElement) - 1,
    );
    expect((cidade as HTMLSelectElement).options[0]?.text).toBe("Todas as cidades");
  });

  it("escolher cidade entra na consulta; o chip remove e 'Limpar filtros' limpa", () => {
    useContactList.mockReturnValue(paginacaoVazia());
    renderizar();

    const cidade = document.getElementById("filtro-cidade") as HTMLSelectElement;
    fireEvent.change(cidade, { target: { value: "São Paulo/SP" } });

    const ultimo = useContactList.mock.calls.at(-1)?.[0] as { cidade?: string[] };
    // O filtro recebe TODAS as variantes canônicas — é o `IN` que casa acento
    // e caixa sem migration.
    expect(ultimo.cidade).toEqual(["São Paulo", "SAO PAULO", "sao paulo"]);

    // Chip com o rótulo canônico e botão de remover.
    const chip = screen.getByText("Cidade: São Paulo/SP");
    expect(chip).toBeTruthy();
    const remover = chip.closest("button") ?? chip.parentElement?.querySelector("button");
    if (remover) fireEvent.click(remover);
    expect(
      (useContactList.mock.calls.at(-1)?.[0] as { cidade?: string[] }).cidade,
    ).toBeUndefined();

    // Escolhe de novo e usa "Limpar filtros".
    fireEvent.change(cidade, { target: { value: "Ribeirão Preto/SP" } });
    fireEvent.click(screen.getByRole("button", { name: /Limpar filtros/ }));
    expect(
      (useContactList.mock.calls.at(-1)?.[0] as { cidade?: string[] }).cidade,
    ).toBeUndefined();
  });

  it("espelha a cidade na URL com acento codificado e leva a lista filtrada no Voltar do cliente", () => {
    useContactList.mockReturnValue(paginacaoComContatos([CONTATO]));
    renderizar();

    const cidade = document.getElementById("filtro-cidade") as HTMLSelectElement;
    fireEvent.change(cidade, { target: { value: "Ribeirão Preto/SP" } });

    // O acento viaja em UTF-8 e a barra vira %2F; a leitura devolve o rótulo.
    expect(window.location.search).toContain("Ribeir%C3%A3o+Preto%2FSP");
    expect(paramsDaUrl().get("cidade")).toBe("Ribeirão Preto/SP");

    const link = screen.getByRole("link", { name: "Cliente Um" });
    const href = link.getAttribute("href") ?? "";
    const url = new URL(href, "http://localhost");
    expect(url.pathname).toBe("/app/contacts/c1");
    const esperado = `/app/contacts?${new URLSearchParams({ cidade: "Ribeirão Preto/SP" }).toString()}`;
    expect(url.searchParams.get("voltar")).toBe(esperado);
  });

  it("remover o filtro de cidade limpa a URL e o retorno do cliente", () => {
    useContactList.mockReturnValue(paginacaoComContatos([CONTATO]));
    renderizar();

    const cidade = document.getElementById("filtro-cidade") as HTMLSelectElement;
    fireEvent.change(cidade, { target: { value: "São Paulo/SP" } });
    expect(paramsDaUrl().get("cidade")).toBe("São Paulo/SP");

    const chip = screen.getByText("Cidade: São Paulo/SP");
    const remover = chip.closest("button") ?? chip.parentElement?.querySelector("button");
    fireEvent.click(remover!);

    expect(paramsDaUrl().get("cidade")).toBeNull();
    expect(
      (useContactList.mock.calls.at(-1)?.[0] as { cidade?: string[] }).cidade,
    ).toBeUndefined();
    const link = screen.getByRole("link", { name: "Cliente Um" });
    expect(link.getAttribute("href")).toBe("/app/contacts/c1");
  });

  it("reload com ?cidade=rótulo recupera o seletor e aplica todas as variantes canônicas", async () => {
    const query = new URLSearchParams({ cidade: "Ribeirão Preto/SP" }).toString();
    abrirComQuery(query);
    useContactList.mockReturnValue(paginacaoComContatos([CONTATO]));
    renderizar();

    await waitFor(() => {
      const ultimo = useContactList.mock.calls.at(-1)?.[0] as { cidade?: string[] };
      expect(ultimo.cidade).toEqual(["Ribeirão Preto", "RIBEIRAO PRETO"]);
    });
    expect((document.getElementById("filtro-cidade") as HTMLSelectElement).value).toBe(
      "Ribeirão Preto/SP",
    );
    expect(screen.getByText("Cidade: Ribeirão Preto/SP")).toBeTruthy();

    const link = screen.getByRole("link", { name: "Cliente Um" });
    const url = new URL(link.getAttribute("href") ?? "", "http://localhost");
    expect(url.searchParams.get("voltar")).toBe(`/app/contacts?${query}`);
  });

  it("link antigo do widget (cidade repetida + uf divergente) continua funcionando e remover limpa os derivados", () => {
    const query = "cidade=Imbituva&cidade=IMBITUVA&uf_divergente_de=PR";
    abrirComQuery(query);
    useContactList.mockReturnValue(paginacaoVazia());
    renderizar();

    const inicial = useContactList.mock.calls.at(-1)?.[0] as {
      cidade?: string[];
      uf?: string;
      uf_divergente_de?: string;
    };
    expect(inicial.cidade).toEqual(["Imbituva", "IMBITUVA"]);
    expect(inicial.uf_divergente_de).toBe("PR");
    expect(inicial.uf).toBeUndefined();

    const chip = screen.getByText("Cidade: Imbituva");
    const remover = chip.closest("button") ?? chip.parentElement?.querySelector("button");
    fireEvent.click(remover!);

    const depois = useContactList.mock.calls.at(-1)?.[0] as {
      cidade?: string[];
      uf?: string;
      uf_divergente_de?: string;
    };
    expect(depois.cidade).toBeUndefined();
    expect(depois.uf_divergente_de).toBeUndefined();
    expect(paramsDaUrl().has("cidade")).toBe(false);
    expect(paramsDaUrl().has("uf_divergente_de")).toBe(false);
  });

  it("trocar a cidade preserva os outros filtros locais e não os grava na URL", () => {
    useContactList.mockReturnValue(
      paginacaoComContatos([{ ...CONTATO, tags: ["vip"] } as Contact]),
    );
    renderizar();

    fireEvent.change(document.getElementById("filtro-tag") as HTMLSelectElement, {
      target: { value: "vip" },
    });
    fireEvent.change(document.getElementById("filtro-cidade") as HTMLSelectElement, {
      target: { value: "São Paulo/SP" },
    });

    const ultimo = useContactList.mock.calls.at(-1)?.[0] as {
      cidade?: string[];
      tag?: string;
    };
    expect(ultimo.tag).toBe("vip");
    expect(ultimo.cidade).toEqual(["São Paulo", "SAO PAULO", "sao paulo"]);
    expect(paramsDaUrl().get("cidade")).toBe("São Paulo/SP");
    expect(paramsDaUrl().get("tag")).toBeNull();
  });
});
