import { describe, expect, it } from "vitest";

import { buscarComRelaxamento, ordenarPorRelevancia } from "@/lib/catalogo/busca";
import {
  filtroIlikeDeCandidatosNoBanco,
  ordenarProdutosDaBusca,
} from "@/lib/catalogo/busca-para-pedido";

const EAN = "7891234567895";

const CATALOGO = [
  { id: "p-ean", codigo: "SKU-9", ean: EAN, nome: "Produto com EAN no campo" },
  { id: "p-legado", codigo: EAN, ean: null, nome: "Produto legado com EAN em codigo" },
  { id: "p-codigo", codigo: "720", ean: null, nome: "Verdinha 720" },
];

describe("busca por produto — EAN e código legado", () => {
  it("buscarComRelaxamento (agente/importação) casa EAN exato no campo ean", () => {
    const r = buscarComRelaxamento(CATALOGO, EAN);
    expect(r.achados.map((a) => a.produto.id)).toEqual(
      expect.arrayContaining(["p-ean", "p-legado"]),
    );
  });

  it("busca explícita 'código <ean>' também casa o campo ean", () => {
    const r = buscarComRelaxamento(CATALOGO, `codigo ${EAN}`);
    expect(r.achados.map((a) => a.produto.id)).toContain("p-ean");
  });

  it("código curto legado continua casando (codigo 720)", () => {
    const r = buscarComRelaxamento(CATALOGO, "codigo 720");
    expect(r.achados.map((a) => a.produto.id)).toContain("p-codigo");
  });

  it("ordenarProdutosDaBusca (rota/tela) põe o EAN exato no topo e não duplica", () => {
    const r = ordenarProdutosDaBusca(CATALOGO, EAN, [CATALOGO[0]!]);
    expect(r[0]?.id).toBe("p-ean");
    expect(r.filter((p) => p.id === "p-ean")).toHaveLength(1);
  });

  it("ordenarPorRelevancia (agente) casa o produto pelo campo ean", () => {
    const r = ordenarPorRelevancia(CATALOGO, EAN);
    expect(r.map((a) => a.produto.id)).toContain("p-ean");
  });

  it("filtro do banco para 'código N' inclui codigo e ean", () => {
    const filtro = filtroIlikeDeCandidatosNoBanco(`codigo ${EAN}`);
    expect(filtro).toContain("codigo.ilike");
    expect(filtro).toContain("ean.ilike");
  });
});
