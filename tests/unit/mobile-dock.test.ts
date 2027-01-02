import { describe, expect, it } from "vitest";

import { destinosDoDock, dockAtivo, rotuloDoDock } from "@/components/shell/MobileDock";

/**
 * O DOCK MOBILE É A PORTA PRINCIPAL — a ordem é decisão do dono.
 *
 * Indicadores, Pedidos, Expedição e Inbox. O `+` central fica entre as duas
 * duplas; Clientes, Produtos, Radar e Inteligência continuam na gaveta. Este
 * teste prende a ordem para o `+` não cair no lugar errado.
 */
describe("dock mobile — prioridade do Mercos", () => {
  it("mostra Indicadores, Pedidos, Expedição e Inbox, nessa ordem", () => {
    const hrefs = destinosDoDock(true, "admin").map((d) => d.href);
    expect(hrefs).toEqual([
      "/app/indicadores",
      "/app/pedidos",
      "/app/expedicao",
      "/app/inbox",
    ]);
  });

  it('o dock usa o rótulo curto "Indicadores", não o título da tela', () => {
    const indicadores = destinosDoDock(true, "admin").find(
      (d) => d.href === "/app/indicadores",
    )!;
    expect(indicadores.label).toBe("Painel de Indicadores");
    expect(rotuloDoDock(indicadores)).toBe("Indicadores");
  });

  it("Radar e Inteligência continuam fora do dock", () => {
    const hrefs = destinosDoDock(true, "admin").map((d) => d.href);
    expect(hrefs).not.toContain("/app/radar");
    expect(hrefs).not.toContain("/app/inteligencia");
  });

  it("viewer também vê os quatro — a prioridade não é permissão", () => {
    const hrefs = destinosDoDock(false, "viewer").map((d) => d.href);
    expect(hrefs).toEqual([
      "/app/indicadores",
      "/app/pedidos",
      "/app/expedicao",
      "/app/inbox",
    ]);
  });
});

describe("dock mobile — item ativo", () => {
  it("Indicadores acende na própria rota e nas subtelas", () => {
    expect(dockAtivo("/app/indicadores", "/app/indicadores")).toBe(true);
    expect(dockAtivo("/app/indicadores", "/app/indicadores/abc")).toBe(true);
    expect(dockAtivo("/app/indicadores", "/app/pedidos")).toBe(false);
  });

  it("os outros destinos continuam ativos nas subtelas", () => {
    expect(dockAtivo("/app/pedidos", "/app/pedidos")).toBe(true);
    expect(dockAtivo("/app/pedidos", "/app/pedidos/123")).toBe(true);
    expect(dockAtivo("/app/expedicao", "/app/expedicao/abc")).toBe(true);
    expect(dockAtivo("/app/inbox", "/app/inbox/abc")).toBe(true);
  });
});

describe("dock mobile — Expedição com o console novo ativo", () => {
  it("usa a URL da zona resolvida no servidor sem duplicar o item", () => {
    const zona = "https://zona-expedicao.exemplo.test";
    const hrefs = destinosDoDock(false, "viewer", zona).map((d) => d.href);
    expect(hrefs).toEqual([
      "/app/indicadores",
      "/app/pedidos",
      zona,
      "/app/inbox",
    ]);
  });
});
