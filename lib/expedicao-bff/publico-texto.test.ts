import { describe, expect, it } from "vitest";

import {
  corPrimariaValida,
  eventosPublicos,
  instrucoesPublicas,
  provasPublicas,
  rotuloStatusPublico,
  urlInstitucional,
  urlLogoPublica,
} from "./publico-texto";

describe("P4.2-08 D-9 — dicionário público de tracking", () => {
  it("status: os 4 slugs fechados têm rótulo aprovado e desconhecido retorna null", () => {
    expect(rotuloStatusPublico("preparando")).toBe("Em preparação");
    expect(rotuloStatusPublico("em_rota")).toBe("Em rota");
    expect(rotuloStatusPublico("entregue")).toBe("Entregue");
    expect(rotuloStatusPublico("cancelado")).toBe("Cancelado");
    expect(rotuloStatusPublico("em_rota", "Em rota")).toBe("Em rota");
    expect(rotuloStatusPublico("em_rota", "texto livre")).toBe("Em rota");
    expect(rotuloStatusPublico("em_rota", "Entregue")).toBe("Em rota");
    expect(rotuloStatusPublico("dispatched")).toBeNull();
    expect(rotuloStatusPublico("")).toBeNull();
    expect(rotuloStatusPublico(null)).toBeNull();
  });

  it("instruções: pelo código, fallback só com texto e nunca o slug", () => {
    expect(
      instrucoesPublicas([
        { codigo: "entrega_em_rota", texto: "ignorado" },
        { codigo: "preparando", texto: "" },
        { codigo: "entrega_concluida" },
        { codigo: "pedido_cancelado" },
        { codigo: "outro_codigo", texto: "Texto público legado." },
        { codigo: "sem_texto", texto: "   " },
        null,
      ]),
    ).toEqual([
      { texto: "Seu pedido está em rota de entrega." },
      { texto: "Seu pedido está em preparação." },
      { texto: "Seu pedido foi entregue." },
      { texto: "Seu pedido foi cancelado." },
      { texto: "Texto público legado." },
    ]);
    expect(instrucoesPublicas("x")).toEqual([]);
  });

  it("eventos: descrição vazia omitida, texto preservado e limite de 50", () => {
    expect(
      eventosPublicos([
        { descricao: "Pedido criado", criado_em: "2027-01-01T12:00:00Z" },
        { descricao: "", criado_em: "2027-01-01T12:01:00Z" },
        { descricao: "  Texto legado  ", criado_em: null },
        null,
      ]),
    ).toEqual([
      { descricao: "Pedido criado", criado_em: "2027-01-01T12:00:00Z" },
      { descricao: "Texto legado", criado_em: null },
    ]);
    expect(
      eventosPublicos(
        Array.from({ length: 70 }, (_, i) => ({ descricao: `E${i}`, criado_em: null })),
      ),
    ).toHaveLength(50);
  });

  it("provas: só tipos conhecidos e URLs https/relativas; desconhecido ou javascript é omitido", () => {
    expect(
      provasPublicas([
        { tipo: "foto_entrega", url_assinada: "https://arquivos.exemplo.invalid/foto" },
        { tipo: "assinatura", url_assinada: "/comprovantes/assinatura" },
        { tipo: "desconhecido", url_assinada: "https://arquivos.exemplo.invalid/x" },
        { tipo: "foto_entrega", url_assinada: "javascript:alert(1)" },
        { tipo: "assinatura", url_assinada: "//evil.example/x" },
        null,
      ]),
    ).toEqual([
      { rotulo: "Foto da entrega", url_assinada: "https://arquivos.exemplo.invalid/foto" },
      { rotulo: "Assinatura da entrega", url_assinada: "/comprovantes/assinatura" },
    ]);
    expect(provasPublicas(null)).toEqual([]);
  });

  it("marca: logo só same-origin ou Storage allowlist (nunca host arbitrário); cor só #RRGGBB; política só http(s)/relativa", () => {
    const storage = "https://projeto.supabase.co";
    const logoStorage = `${storage}/storage/v1/object/public/brand-logos/org/logo.png`;
    expect(urlLogoPublica("/brand/logo.svg")).toBe("/brand/logo.svg");
    expect(urlLogoPublica(logoStorage, storage)).toBe(logoStorage);
    for (const ruim of [
      "https://cdn.exemplo.invalid/logo.png",
      "//evil.example/x",
      "javascript:alert(1)",
      "http://exemplo.invalid/x",
      "/x/../y",
      "/x y",
      '"/x"',
      "data:image/png;base64,x",
      `${storage}/storage/v1/object/public/outro-bucket/logo.png`,
      `${logoStorage}?x=1`,
      null,
    ]) {
      expect(urlLogoPublica(ruim, storage)).toBeNull();
    }
    expect(corPrimariaValida("#0F766E")).toBe("#0F766E");
    for (const ruim of ["red", "#fff", "#12345", "#GGGGGG", "url(x)", null, 12]) {
      expect(corPrimariaValida(ruim)).toBeNull();
    }
    expect(urlInstitucional("/legal/privacidade")).toBe("/legal/privacidade");
    expect(urlInstitucional("https://exemplo.invalid/privacidade")).toBe(
      "https://exemplo.invalid/privacidade",
    );
    expect(urlInstitucional("javascript:alert(1)")).toBeNull();
    expect(urlInstitucional("//evil.example/x")).toBeNull();
    expect(urlInstitucional("")).toBeNull();
  });
});
