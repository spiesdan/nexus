import { describe, expect, it } from "vitest";

import { destinosDoDock, dockAtivo } from "@/components/shell/MobileDock";

/**
 * O DOCK MOBILE É A PORTA PRINCIPAL — e no Mercos ela é comercial.
 *
 * O painel mobile do Mercos (medido em 2026-12-03) prioriza Indicadores,
 * Pedidos, Clientes e Produtos. Radar, Inteligência e Inbox não são destinos
 * principais; continuam na gaveta, que tem o sidebar completo. Este teste
 * prende a ordem para o `+` central não cair no lugar errado.
 */
describe("dock mobile — prioridade do Mercos", () => {
  it("mostra Indicadores, Pedidos, Clientes e Produtos, nessa ordem", () => {
    const hrefs = destinosDoDock(true, "admin").map((d) => d.href);
    expect(hrefs).toEqual([
      "/app",
      "/app/pedidos",
      "/app/contacts",
      "/app/products",
    ]);
  });

  it("Radar, Inteligência e Inbox não são destinos principais", () => {
    const hrefs = destinosDoDock(true, "admin").map((d) => d.href);
    expect(hrefs).not.toContain("/app/radar");
    expect(hrefs).not.toContain("/app/inteligencia");
    expect(hrefs).not.toContain("/app/inbox");
  });

  it("viewer também vê os quatro — a prioridade não é permissão", () => {
    const hrefs = destinosDoDock(false, "viewer").map((d) => d.href);
    expect(hrefs).toEqual([
      "/app",
      "/app/pedidos",
      "/app/contacts",
      "/app/products",
    ]);
  });
});

describe("dock mobile — item ativo", () => {
  it("/app só acende na home exata, não em toda rota do tenant", () => {
    expect(dockAtivo("/app", "/app")).toBe(true);
    expect(dockAtivo("/app", "/app/pedidos")).toBe(false);
    expect(dockAtivo("/app", "/app/contacts/abc")).toBe(false);
    expect(dockAtivo("/app", "/app/indicadores")).toBe(false);
  });

  it("os outros destinos continuam ativos nas subtelas", () => {
    expect(dockAtivo("/app/pedidos", "/app/pedidos")).toBe(true);
    expect(dockAtivo("/app/pedidos", "/app/pedidos/123")).toBe(true);
    expect(dockAtivo("/app/contacts", "/app/contacts/abc")).toBe(true);
    expect(dockAtivo("/app/products", "/app/products/abc")).toBe(true);
  });
});
