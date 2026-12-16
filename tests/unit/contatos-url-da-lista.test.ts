import { describe, expect, it } from "vitest";

import {
  CAMINHO_CLIENTES,
  destinoVoltarSeguro,
  hrefDoContato,
  hrefDoDetalheDoContato,
  lerFiltroCidadeDaUrl,
  queryComCidade,
  urlDaListaComQuery,
} from "@/lib/contacts/url-da-lista";

describe("URL do filtro de cidade em Clientes", () => {
  it("codifica o rótulo com acento e barra e devolve o mesmo texto ao ler", () => {
    const query = queryComCidade("", "Ribeirão Preto/SP");
    expect(query).toBe("cidade=Ribeir%C3%A3o+Preto%2FSP");
    expect(urlDaListaComQuery(query)).toBe("/app/contacts?cidade=Ribeir%C3%A3o+Preto%2FSP");

    const lido = lerFiltroCidadeDaUrl(new URLSearchParams(query));
    expect(lido.cidade).toEqual({
      nome: "Ribeirão Preto/SP",
      uf: "",
      rotulo: "Ribeirão Preto/SP",
      variantes: ["Ribeirão Preto/SP"],
    });
  });

  it("remove cidade, uf e uf_divergente_de ao limpar, preservando chaves de outros donos", () => {
    const atual = new URLSearchParams({
      cidade: "Ribeirão Preto/SP",
      uf: "SP",
      uf_divergente_de: "PR",
      utm: "campanha",
    }).toString();

    const limpa = queryComCidade(atual, null);
    const q = new URLSearchParams(limpa);
    expect(q.get("cidade")).toBeNull();
    expect(q.get("uf")).toBeNull();
    expect(q.get("uf_divergente_de")).toBeNull();
    expect(q.get("utm")).toBe("campanha");
  });

  it("lê o link antigo do widget com variantes cruas e UF divergente, normalizando a UF", () => {
    const lido = lerFiltroCidadeDaUrl(
      new URLSearchParams("cidade=Imbituva&cidade=IMBITUVA&uf_divergente_de=pr"),
    );
    expect(lido.cidade?.variantes).toEqual(["Imbituva", "IMBITUVA"]);
    expect(lido.cidade?.rotulo).toBe("Imbituva");
    expect(lido.uf).toBeUndefined();
    expect(lido.ufDivergenteDe).toBe("PR");
  });

  it("só aceita retorno para a própria lista de Clientes", () => {
    const filtrada = `/app/contacts?${new URLSearchParams({ cidade: "São Paulo/SP" }).toString()}`;
    expect(destinoVoltarSeguro(filtrada)).toBe(filtrada);
    expect(destinoVoltarSeguro("/app/contacts")).toBe(CAMINHO_CLIENTES);
    for (const ruim of [
      "https://evil.example/app/contacts",
      "//evil.example/app/contacts",
      "/app/admin",
      "/app/contacts/123",
      "/app/contacts/../admin",
      "/app/contacts\r\nSet-Cookie: x=1",
      "javascript:alert(1)",
      "/app\\contacts",
    ]) {
      expect(destinoVoltarSeguro(ruim), ruim).toBe(CAMINHO_CLIENTES);
    }
  });

  it("o link do cliente só carrega ?voltar quando a lista tem filtro, e o paginador preserva o retorno", () => {
    expect(hrefDoContato("c1")).toBe("/app/contacts/c1");
    expect(hrefDoContato("c1", "/app/contacts")).toBe("/app/contacts/c1");

    const lista = `/app/contacts?${new URLSearchParams({ cidade: "Ribeirão Preto/SP" }).toString()}`;
    const href = hrefDoContato("c1", lista);
    const url = new URL(href, "http://localhost");
    expect(url.pathname).toBe("/app/contacts/c1");
    expect(url.searchParams.get("voltar")).toBe(lista);

    const pagina = new URL(
      hrefDoDetalheDoContato("c1", { compras: 2, voltar: lista }),
      "http://localhost",
    );
    expect(pagina.searchParams.get("compras")).toBe("2");
    expect(pagina.searchParams.get("voltar")).toBe(lista);
  });
});
