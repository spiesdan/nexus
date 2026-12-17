import { describe, expect, it } from "vitest";

import {
  EVENTO_GEOCODIFICAR_CONTATO,
  EVENTO_GEOCODIFICAR_DESTINO,
  enfileirarGeocodificacaoDeContato,
  enfileirarGeocodificacaoDeDestinos,
  type ClienteDaFila,
} from "./geocodificacao-fila";

/**
 * A fila é medida pela REGRA, com client falso: quem entra, quem é barrado e
 * qual evento sai. O banco de verdade é coberto pelos invariantes/rotas.
 */
function fakeFila(dados: Record<string, unknown[]>) {
  const eventos: { fn: string; args: Record<string, unknown> }[] = [];
  const cliente = {
    from: (tabela: string) => ({
      select: () => {
        const filtro = {
          eq: () => filtro,
          in: () => Promise.resolve({ data: dados[tabela] ?? [], error: null }),
        };
        return filtro;
      },
    }),
    rpc: (fn: string, args: Record<string, unknown>) => {
      eventos.push({ fn, args });
      return Promise.resolve({ error: null });
    },
  };
  return { cliente: cliente as unknown as ClienteDaFila, eventos };
}

const DESTINO_BASE = {
  id: "dest-1",
  endereco: "Rua Marechal Deodoro, 484 — Centro, Mafra/SC, 89300-000",
  numero: "484",
  complemento: null,
  bairro: "Centro",
  cidade: "Mafra",
  uf: "SC",
  cep: "89300-000",
  latitude: null,
  longitude: null,
  geo_status: "pendente",
  geo_fonte: null,
  entrada_id: null,
};

describe("fila de destinos", () => {
  it("endereço completo e pendente entra como shipment.geocode_requested", async () => {
    const { cliente, eventos } = fakeFila({ shipment_destinations: [DESTINO_BASE] });
    const r = await enfileirarGeocodificacaoDeDestinos(cliente, "org-1", ["dest-1"], "req-1");

    expect(r.enfileirados).toBe(1);
    expect(eventos).toHaveLength(1);
    expect(eventos[0]!.args.p_event_type).toBe(EVENTO_GEOCODIFICAR_DESTINO);
    expect(eventos[0]!.args.p_entity_kind).toBe("shipment_destination");
    expect(eventos[0]!.args.p_entity_id).toBe("dest-1");
    expect(eventos[0]!.args.p_organization_id).toBe("org-1");
  });

  it("endereço incompleto não gasta requisição e devolve o campo que falta", async () => {
    const { cliente, eventos } = fakeFila({
      shipment_destinations: [
        { ...DESTINO_BASE, endereco: null, logradouro: "Rodovia BR 476", cidade: null, cep: null },
      ],
    });
    const r = await enfileirarGeocodificacaoDeDestinos(cliente, "org-1", ["dest-1"]);

    expect(r.enfileirados).toBe(0);
    expect(r.incompletos).toEqual([
      expect.objectContaining({ id: "dest-1", campos_faltando: ["cidade"] }),
    ]);
    expect(eventos).toHaveLength(0);
  });

  it("pino manual/entrada nunca entra na fila", async () => {
    const manual = fakeFila({
      shipment_destinations: [{ ...DESTINO_BASE, geo_fonte: "manual" }],
    });
    expect((await enfileirarGeocodificacaoDeDestinos(manual.cliente, "org-1", ["dest-1"])).enfileirados).toBe(0);
    expect(manual.eventos).toHaveLength(0);

    const entrada = fakeFila({
      shipment_destinations: [{ ...DESTINO_BASE, entrada_id: "entrada-1" }],
    });
    expect((await enfileirarGeocodificacaoDeDestinos(entrada.cliente, "org-1", ["dest-1"])).enfileirados).toBe(0);
    expect(entrada.eventos).toHaveLength(0);
  });

  it("destino já ok e idempotente: reenfileirar não consulta de novo", async () => {
    const { cliente, eventos } = fakeFila({
      shipment_destinations: [
        { ...DESTINO_BASE, latitude: -26.1, longitude: -50.1, geo_status: "ok", geo_fonte: "nominatim:numero" },
      ],
    });
    const r = await enfileirarGeocodificacaoDeDestinos(cliente, "org-1", ["dest-1"]);
    expect(r.enfileirados).toBe(0);
    expect(eventos).toHaveLength(0);
  });

  it("linha só município/UF (Canoinhas/SC) não entra na fila e devolve logradouro faltando", async () => {
    const { cliente, eventos } = fakeFila({
      shipment_destinations: [
        {
          ...DESTINO_BASE,
          endereco: "Canoinhas/SC",
          numero: null,
          complemento: null,
          bairro: null,
          cidade: "Canoinhas",
          uf: "SC",
          cep: null,
        },
      ],
    });
    const r = await enfileirarGeocodificacaoDeDestinos(cliente, "org-1", ["dest-1"]);

    expect(r.enfileirados).toBe(0);
    expect(r.incompletos[0]?.campos_faltando).toContain("logradouro");
    expect(eventos).toHaveLength(0);
  });

  it("destino com bairro + município/UF (Centro, Canoinhas/SC) não entra na fila", async () => {
    const { cliente, eventos } = fakeFila({
      shipment_destinations: [
        {
          ...DESTINO_BASE,
          endereco: "Centro, Canoinhas/SC",
          numero: null,
          complemento: null,
          bairro: "Centro",
          cidade: "Canoinhas",
          uf: "SC",
          cep: null,
        },
      ],
    });
    const r = await enfileirarGeocodificacaoDeDestinos(cliente, "org-1", ["dest-1"]);

    expect(r.enfileirados).toBe(0);
    expect(r.incompletos[0]?.campos_faltando).toContain("logradouro");
    expect(eventos).toHaveLength(0);
  });

  it("destino com linha só município sem UF (Canoinhas) e coluna cidade preenchida não entra na fila", async () => {
    const { cliente, eventos } = fakeFila({
      shipment_destinations: [
        {
          ...DESTINO_BASE,
          endereco: "Canoinhas",
          numero: null,
          complemento: null,
          bairro: null,
          cidade: "Canoinhas",
          uf: "SC",
          cep: null,
        },
      ],
    });
    const r = await enfileirarGeocodificacaoDeDestinos(cliente, "org-1", ["dest-1"]);

    expect(r.enfileirados).toBe(0);
    expect(r.incompletos[0]?.campos_faltando).toContain("logradouro");
    expect(eventos).toHaveLength(0);
  });

  it("rua sem número (Rua X, Canoinhas/SC) continua sendo enfileirada", async () => {
    const { cliente, eventos } = fakeFila({
      shipment_destinations: [
        {
          ...DESTINO_BASE,
          endereco: "Rua X, Canoinhas/SC",
          numero: null,
          complemento: null,
          bairro: null,
          cidade: "Canoinhas",
          uf: "SC",
          cep: null,
        },
      ],
    });
    const r = await enfileirarGeocodificacaoDeDestinos(cliente, "org-1", ["dest-1"]);

    expect(r.enfileirados).toBe(1);
    expect(r.incompletos).toHaveLength(0);
    expect(eventos).toHaveLength(1);
  });

  it("avulso (sem contato) com linha completa entra — a linha é o endereço", async () => {
    const { cliente, eventos } = fakeFila({
      shipment_destinations: [
        {
          ...DESTINO_BASE,
          endereco: "RUA GUSTAVO SCHUARTZ, 80 — CENTRO, PAULA FREITAS/PR, 89460-000",
          bairro: null,
          cidade: null,
          uf: null,
          cep: null,
        },
      ],
    });
    const r = await enfileirarGeocodificacaoDeDestinos(cliente, "org-1", ["dest-1"]);
    expect(r.enfileirados).toBe(1);
    expect(eventos).toHaveLength(1);
  });
});

describe("fila do cache de contato", () => {
  const CONTATO = {
    id: "contato-1",
    logradouro: "Rua Marechal Deodoro",
    numero_end: "484",
    complemento: null,
    bairro: "Centro",
    cidade: "Mafra",
    uf: "SC",
    cep: "89300-000",
    latitude: null,
    longitude: null,
    geo_status: "pendente",
    geo_fonte: null,
  };

  it("contato com endereço completo entra como contact.geocode_requested", async () => {
    const { cliente, eventos } = fakeFila({ contacts: [CONTATO] });
    const r = await enfileirarGeocodificacaoDeContato(cliente, "org-1", "contato-1", "req-1");
    expect(r.enfileirados).toBe(1);
    expect(eventos[0]!.args.p_event_type).toBe(EVENTO_GEOCODIFICAR_CONTATO);
    expect(eventos[0]!.args.p_entity_kind).toBe("contact");
  });

  it("contato com pino manual não é sobrescrito pelo cache", async () => {
    const { cliente, eventos } = fakeFila({ contacts: [{ ...CONTATO, geo_fonte: "manual" }] });
    const r = await enfileirarGeocodificacaoDeContato(cliente, "org-1", "contato-1");
    expect(r.enfileirados).toBe(0);
    expect(eventos).toHaveLength(0);
  });
});
