/**
 * MATRIZ E · 2 — ESCALA: 500+ contatos e 500+ produtos.
 *
 * Duas perguntas diferentes, e as duas precisam de prova:
 *
 *  1. **A busca responde?** A lista local é filtrada a cada tecla; com 600
 *     itens isso não pode travar o campo. Aqui se mede o tempo de uma rajada de
 *     teclas e se confere que a lista exibida respeita o teto da tela.
 *  2. **O catálogo inteiro vai para o browser?** Vai um LOTE limitado (2.000
 *     produtos, 500 contatos) — o resto é coberto pela busca no servidor. O
 *     teste lê a página para prender o teto: sem ele, "catálogo grande" volta a
 *     ser um carregamento único que ninguém mediu.
 *
 * O teto de 2.000 não é decorativo: a instalação real tinha 635 produtos e o
 * `.limit(500)` fixo escondia 135 deles (`tests/unit/products-limite.test.ts`).
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as React from "react";

import {
  LIMITE_DA_LISTA,
  ProductSearch,
  filtrarProdutos,
} from "@/app/app/pedidos/novo/_produtos";
import { CustomerSelector, filtrarContatos } from "@/app/app/pedidos/novo/_cliente";
import type { Produto } from "@/lib/schemas/produtos";
import { apiClient } from "@/lib/api/client";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));
vi.mock("@/lib/api/client", () => ({ apiClient: { get: vi.fn() } }));

const QUANTOS = 600;

/**
 * Régua de tempo RELATIVA para as rajadas de busca.
 *
 * Um `performance.now()` absoluto contra 500 ms media 579,9 ms no CI sob carga
 * (run 50544426459) com o mesmo algoritmo levando ~170 ms aqui: o relógio de
 * parede do runner reprovava teste saudável. Agora medimos, na mesma máquina e
 * no mesmo instante, uma varredura linear equivalente sobre os mesmos textos
 * (normalização sem o ranking) e comparamos pela razão, com folga larga. Carga
 * que desacelera a busca desacelera a calibração junto; pico isolado de GC é
 * absorvido pelo mínimo de 3 rodadas e pelo piso absoluto.
 */
function textoNormalizadoParaCalibrar(texto: string): string {
  return texto.normalize("NFD").toLowerCase().replace(/[\u0300-\u036f]/g, "");
}

function medirMenorTempo(rodadas: number, fn: () => number): number {
  let menor = Number.POSITIVE_INFINITY;
  let ultimo = 0;
  for (let r = 0; r < rodadas; r++) {
    const inicio = performance.now();
    ultimo = fn();
    menor = Math.min(menor, performance.now() - inicio);
  }
  // O resultado é usado para o JIT não descartar o trabalho medido.
  expect(Number.isFinite(ultimo)).toBe(true);
  return menor;
}

function rajadaRelativa({
  alvo,
  calibracao,
  fator,
  pisoMs,
}: {
  alvo: () => number;
  calibracao: () => number;
  fator: number;
  pisoMs: number;
}): { tempoAlvo: number; tempoBase: number; teto: number } {
  alvo();
  calibracao(); // aquece o JIT antes de cronometrar
  const tempoBase = medirMenorTempo(3, calibracao);
  const tempoAlvo = medirMenorTempo(3, alvo);
  return { tempoAlvo, tempoBase, teto: Math.max(pisoMs, tempoBase * fator) };
}

function catalogo(): Produto[] {
  return Array.from({ length: QUANTOS }, (_, i) => ({
    id: `p-${i}`,
    codigo: `AGUA-${String(i).padStart(4, "0")}`,
    nome: `Água sanitária ${i} L`,
    marca: "Marca",
    categoria: "Limpeza",
    preco_cents: 1000 + i,
    moeda: "BRL",
    custo_cents: null,
    controla_estoque: false,
    quantidade: 0,
    ativo: true,
    unidade: "un",
    multiplo: 1,
  })) as unknown as Produto[];
}

function carteira() {
  return Array.from({ length: QUANTOS }, (_, i) => ({
    id: `c-${i}`,
    fantasia: `Cliente ${i}`,
    display_name: `CLIENTE ${i} LTDA`,
    name: `CLIENTE ${i} LTDA`,
    phone_number: `+55319${String(i).padStart(7, "0")}`,
    email: null,
  }));
}

beforeEach(() => {
  vi.mocked(apiClient.get).mockResolvedValue({ data: [] } as never);
});

afterEach(() => {
  cleanup();
  vi.mocked(apiClient.get).mockReset();
});

describe("600 produtos: a busca continua respondendo", () => {
  it("uma rajada de teclas filtra sem travar e a lista respeita o teto", async () => {
    render(
      <ProductSearch
        produtos={catalogo()}
        tabela={null}
        ultimosPrecos={new Map()}
        inputRef={React.createRef<HTMLInputElement>()}
        aoAdicionar={vi.fn()}
        textos={{ produtos: "Produtos", buscarProduto: "Buscar produto" }}
      />,
    );
    const campo = screen.getByLabelText("Produtos");

    for (const termo of ["a", "ág", "águ", "água", "água ", "água s", "água sa"]) {
      fireEvent.change(campo, { target: { value: termo } });
    }
    // O resultado da busca é `option` dentro do combobox (nome acessível de
    // gente), não `button`: a régua é a mesma, o papel é o correto.
    await waitFor(() => expect(screen.getAllByRole("option").length).toBeGreaterThan(0));

    // O teto é o da tela (LIMITE_DA_LISTA): um catálogo grande não vira uma
    // lista de 600 opções no celular do vendedor, e a busca diz quando cortou.
    expect(screen.getAllByRole("option").length).toBeLessThanOrEqual(LIMITE_DA_LISTA);

    // O TEMPO é medido na função que a tela chama, sem `waitFor`/React no meio:
    // cronometrar o render fazia a régua medir a carga da máquina (3 s num run
    // com outros builds) em vez do algoritmo. 50 buscas em 600 produtos: a
    // razão normal medida aqui foi ~21x a calibração local (~170 ms contra
    // ~8 ms); o teto de 100x (≈5x de folga) e o piso de 1 s absorvem a carga
    // do runner, e uma regressão de ordem de grandeza ainda reprova.
    const produtos = catalogo();
    const nomes = produtos.map((p) => p.nome);
    const { tempoAlvo, tempoBase, teto } = rajadaRelativa({
      alvo: () => {
        let achados = 0;
        for (let i = 0; i < 50; i++) achados += filtrarProdutos(produtos, "água sa").length;
        return achados;
      },
      calibracao: () => {
        let achados = 0;
        for (let i = 0; i < 50; i++) {
          for (const nome of nomes) {
            if (textoNormalizadoParaCalibrar(nome).includes("agua sa")) achados += 1;
          }
        }
        return achados;
      },
      fator: 100,
      pisoMs: 1_000,
    });
    expect(
      tempoAlvo,
      `rajada de 50 buscas: ${tempoAlvo.toFixed(1)} ms (calibração ${tempoBase.toFixed(1)} ms, teto ${teto.toFixed(1)} ms)`,
    ).toBeLessThan(teto);
  });

  it("a rajada vira UMA consulta ao servidor, não uma por tecla", async () => {
    render(
      <ProductSearch
        produtos={catalogo()}
        tabela={null}
        ultimosPrecos={new Map()}
        inputRef={React.createRef<HTMLInputElement>()}
        aoAdicionar={vi.fn()}
        textos={{ produtos: "Produtos", buscarProduto: "Buscar produto" }}
      />,
    );
    const campo = screen.getByLabelText("Produtos");
    const get = vi.mocked(apiClient.get);
    get.mockClear();

    for (const termo of ["ag", "agu", "agua", "agua s", "agua sa"]) {
      fireEvent.change(campo, { target: { value: termo } });
    }
    await waitFor(() => expect(get).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 400));

    expect(get).toHaveBeenCalledTimes(1);
    expect(String(get.mock.calls[0]?.[0])).toContain("limite=100");
  });

  it("scanner: código exato FORA do lote carregado entra pelo servidor", async () => {
    // O bip chega e o Enter vem antes dos 150 ms do debounce remoto. Sem a
    // leitura por chave no Enter, um produto que existe mas não está nos 2.000
    // carregados responderia "não encontrado" — e o vendedor cadastraria de
    // novo, duplicando o catálogo.
    const fora = {
      id: "p-fora-scanner",
      codigo: "7899999999999",
      nome: "Produto fora do lote (scanner)",
      marca: null,
      categoria: null,
      preco_cents: 1290,
      moeda: "BRL",
      controla_estoque: false,
      quantidade: 0,
      ativo: true,
      unidade: "un",
      multiplo: 1,
    } as unknown as Produto;
    vi.mocked(apiClient.get).mockImplementation((url: string) =>
      Promise.resolve(
        String(url).includes("7899999999999")
          ? { data: [fora] }
          : { data: [] },
      ) as never,
    );

    const aoAdicionar = vi.fn();
    render(
      <ProductSearch
        produtos={catalogo()}
        tabela={null}
        ultimosPrecos={new Map()}
        inputRef={React.createRef<HTMLInputElement>()}
        aoAdicionar={aoAdicionar}
        textos={{ produtos: "Produtos", buscarProduto: "Buscar produto" }}
      />,
    );
    const campo = screen.getByLabelText("Produtos");

    fireEvent.change(campo, { target: { value: "7899999999999" } });
    fireEvent.keyDown(campo, { key: "Enter" });

    await waitFor(() => expect(aoAdicionar).toHaveBeenCalledWith(fora, 1));
    expect(aoAdicionar).toHaveBeenCalledTimes(1);
  });

  it("produto fora do lote carregado é achado pela busca remota", async () => {
    // O caso que a página não pode resolver sozinha: o produto existe no banco
    // e não está entre os 2.000 carregados.
    const fora = {
      id: "p-fora",
      codigo: "7891234567895",
      nome: "Água sanitária 5 L (fora do lote)",
      marca: null,
      preco_cents: 1290,
      moeda: "BRL",
      controla_estoque: false,
      quantidade: 0,
      ativo: true,
      unidade: "un",
      multiplo: 1,
    } as unknown as Produto;
    vi.mocked(apiClient.get).mockResolvedValue({ data: [fora] } as never);

    render(
      <ProductSearch
        produtos={catalogo()}
        tabela={null}
        ultimosPrecos={new Map()}
        inputRef={React.createRef<HTMLInputElement>()}
        aoAdicionar={vi.fn()}
        textos={{ produtos: "Produtos", buscarProduto: "Buscar produto" }}
      />,
    );
    const campo = screen.getByLabelText("Produtos");

    fireEvent.change(campo, { target: { value: "7891234567895" } });
    await waitFor(() => expect(screen.getByText("Água sanitária 5 L (fora do lote)")).toBeTruthy());
  });
});

describe("600 contatos: o seletor continua respondendo", () => {
  it("filtra a carteira a cada tecla e mostra no máximo 8 opções", async () => {
    render(
      <CustomerSelector
        contatos={carteira()}
        contatoId={null}
        clienteNome=""
        aoEscolher={vi.fn()}
        textos={{ cliente: "Cliente", buscarCliente: "Buscar", clienteAvulso: "avulso" }}
      />,
    );
    const campo = screen.getByLabelText("Cliente");

    for (const termo of ["c", "cl", "cli", "clie", "client", "cliente 5", "cliente 599"]) {
      fireEvent.change(campo, { target: { value: termo } });
    }

    // "cliente 599" é um só; a lista não pode ter 600 botões.
    const opcoes = screen.getAllByRole("button").filter((b) => /Cliente \d/.test(b.textContent ?? ""));
    expect(opcoes.length).toBeLessThanOrEqual(8);
    expect(opcoes.length).toBeGreaterThan(0);

    // Mesma régua relativa da busca de produtos: 50 filtradas na carteira de
    // 600, calibradas contra uma varredura linear dos mesmos textos.
    const carteiraLocal = carteira();
    const textosDosContatos = carteiraLocal.map((c) =>
      [c.fantasia, c.display_name, c.name, c.phone_number, c.email]
        .filter(Boolean)
        .join(" "),
    );
    const { tempoAlvo, tempoBase, teto } = rajadaRelativa({
      alvo: () => {
        let achados = 0;
        for (let i = 0; i < 50; i++) {
          achados += filtrarContatos(carteiraLocal, [], "cliente 599").length;
        }
        return achados;
      },
      calibracao: () => {
        let achados = 0;
        for (let i = 0; i < 50; i++) {
          for (const texto of textosDosContatos) {
            if (textoNormalizadoParaCalibrar(texto).includes("cliente 599")) achados += 1;
          }
        }
        return achados;
      },
      fator: 20,
      pisoMs: 500,
    });
    expect(
      tempoAlvo,
      `rajada de 50 buscas de contato: ${tempoAlvo.toFixed(1)} ms (calibração ${tempoBase.toFixed(1)} ms, teto ${teto.toFixed(1)} ms)`,
    ).toBeLessThan(teto);
  });
});

describe("o browser não recebe o catálogo inteiro", () => {
  it("a página lê o catálogo em blocos de até 1000 e a busca do produto pergunta ao servidor o resto", () => {
    const raiz = process.cwd();
    const pagina = readFileSync(path.join(raiz, "app/app/pedidos/novo/page.tsx"), "utf8");
    const catalogo = readFileSync(path.join(raiz, "app/app/pedidos/novo/catalogo.ts"), "utf8");
    const busca = readFileSync(path.join(raiz, "app/app/pedidos/novo/_produtos.tsx"), "utf8");

    // O PostgREST corta cada leitura em 1.000 linhas mesmo com `.limit(2000)`.
    // A página precisa paginar no banco (com ordem estável) até o teto explícito
    // do lote — senão os VERDINHA além da linha 1.000 somem em silêncio.
    expect(pagina).toContain("carregarCatalogoDoPedido");
    expect(pagina).not.toContain(".limit(2000)");
    expect(catalogo).toContain("lerEmPaginas");
    expect(catalogo).toContain(".range(de, ate)");
    expect(catalogo).toContain("TETO_DO_CATALOGO_DO_PEDIDO = 2000");
    expect(catalogo).toContain("tamanho: PAGINA_DO_POSTGREST");
    expect(pagina).toContain(".limit(500)");
    // ... e o que ficou fora do lote (ou além do teto) chega por aqui.
    expect(busca).toContain("/api/v1/products?busca=");
    expect(busca).toContain("limite=100");
  });
});

describe("seletor de cliente — fecha ao escolher e não mostra remoto antigo", () => {
  it("digita daniel, escolhe, a lista fecha e os remotos da busca anterior somem", async () => {
    const locais = [
      {
        id: "c-daniel",
        fantasia: "Daniel Local",
        display_name: "Daniel Local",
        name: "Daniel Local",
        phone_number: null,
        email: null,
      },
      {
        id: "c-outro",
        fantasia: "Outro Cliente",
        display_name: "Outro Cliente",
        name: "Outro Cliente",
        phone_number: null,
        email: null,
      },
    ];
    const anaRemota = {
      id: "r-ana",
      fantasia: "Ana Remota",
      display_name: "Ana Remota",
      name: "Ana Remota",
      phone_number: null,
      email: null,
    };
    vi.mocked(apiClient.get).mockImplementation((url: string) =>
      Promise.resolve(
        String(url).includes("search=ana") ? { data: [anaRemota] } : { data: [] },
      ) as never,
    );

    const escolhido = vi.fn();
    render(
      <CustomerSelector
        contatos={locais}
        contatoId={null}
        clienteNome=""
        aoEscolher={escolhido}
        textos={{ cliente: "Cliente", buscarCliente: "Buscar", clienteAvulso: "avulso" }}
      />,
    );
    const campo = screen.getByLabelText("Cliente");

    fireEvent.focus(campo);
    fireEvent.change(campo, { target: { value: "ana" } });
    await waitFor(() => expect(screen.getByRole("button", { name: /Ana Remota/ })).toBeTruthy(), {
      timeout: 1500,
    });

    fireEvent.change(campo, { target: { value: "daniel" } });
    // O resultado da consulta anterior não pode sobreviver ao termo novo.
    expect(screen.queryByRole("button", { name: /Ana Remota/ })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Daniel Local/ }));
    expect(escolhido).toHaveBeenCalledWith("c-daniel", "Daniel Local");
    // Fechou: a opção não está mais na tela.
    expect(screen.queryByRole("button", { name: /Daniel Local/ })).toBeNull();

    // Reabre ao focar, sem ressuscitar o remoto antigo.
    fireEvent.focus(campo);
    expect(screen.getByRole("button", { name: /Daniel Local/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Ana Remota/ })).toBeNull();
  });
});
