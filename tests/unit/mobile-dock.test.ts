import { describe, expect, it } from "vitest";

import { destinosDoDock } from "@/components/shell/MobileDock";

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
      "/app/indicadores",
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
      "/app/indicadores",
      "/app/pedidos",
      "/app/contacts",
      "/app/products",
    ]);
  });
});
