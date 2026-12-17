import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import { geocodificarLinha, processarEventoDeGeocodificacao } from "./geocodificacao-worker";
import type { ResultadoGeo } from "./geocodificacao";

interface ChamadaDeUpdate {
  tabela: string;
  patch: Record<string, unknown>;
}

function fakeAdmin(linhas: Record<string, unknown | null>, updates: ChamadaDeUpdate[]) {
  return {
    from: (tabela: string) => ({
      select: () => {
        const filtro = {
          eq: () => filtro,
          maybeSingle: () => Promise.resolve({ data: linhas[tabela] ?? null, error: null }),
        };
        return filtro;
      },
      update: (patch: Record<string, unknown>) => {
        updates.push({ tabela, patch });
        const filtro = {
          eq: () => filtro,
          then: (resolver: (v: unknown) => unknown) =>
            Promise.resolve({ error: null }).then(resolver),
        };
        return filtro;
      },
    }),
  } as unknown as SupabaseClient;
}

const DESTINO = {
  id: "dest-1",
  endereco: "Rua Marechal Deodoro, 484 — Centro, Mafra/SC",
  numero: "484",
  complemento: null,
  bairro: "Centro",
  cidade: "Mafra",
  uf: "SC",
  cep: "89300-000",
  latitude: null as number | null,
  longitude: null as number | null,
  geo_status: "pendente",
  geo_fonte: null as string | null,
  entrada_id: null as string | null,
};

const OK: ResultadoGeo = { estado: "ok", latitude: -26.1, longitude: -50.1, precisao: "numero" };
const ERRO: ResultadoGeo = { estado: "erro", latitude: null, longitude: null, precisao: null };

describe("geocodificarLinha — destino", () => {
  it("sucesso grava coordenada, status ok e fonte nominatim", async () => {
    const updates: ChamadaDeUpdate[] = [];
    const admin = fakeAdmin({}, updates);
    const geocodificar = vi.fn().mockResolvedValue(OK);

    const r = await geocodificarLinha("org-1", "shipment_destination", DESTINO, { admin, geocodificar });

    expect(r.status).toBe("ok");
    expect(geocodificar).toHaveBeenCalledTimes(1);
    expect(updates).toHaveLength(1);
    expect(updates[0]!.tabela).toBe("shipment_destinations");
    expect(updates[0]!.patch).toMatchObject({
      latitude: -26.1,
      longitude: -50.1,
      geo_status: "ok",
      geo_fonte: "nominatim:numero",
    });
  });

  it("falha do provedor NÃO apaga pino válido (patch sem latitude/longitude)", async () => {
    const updates: ChamadaDeUpdate[] = [];
    const admin = fakeAdmin({}, updates);
    const geocodificar = vi.fn().mockResolvedValue(ERRO);
    const comPino = { ...DESTINO, latitude: -26.5, longitude: -50.5, geo_status: "erro" };

    const r = await geocodificarLinha("org-1", "shipment_destination", comPino, { admin, geocodificar });

    expect(r.status).toBe("error");
    expect(updates).toHaveLength(1);
    expect(updates[0]!.patch).not.toHaveProperty("latitude");
    expect(updates[0]!.patch).not.toHaveProperty("longitude");
  });

  it("estado erro do provedor em pino pendente grava aviso e pede retry", async () => {
    const updates: ChamadaDeUpdate[] = [];
    const admin = fakeAdmin({}, updates);
    const geocodificar = vi.fn().mockResolvedValue(ERRO);

    const r = await geocodificarLinha("org-1", "shipment_destination", DESTINO, { admin, geocodificar });

    expect(r.status).toBe("error");
    expect(updates[0]!.patch).toMatchObject({ geo_status: "erro", geo_fonte: "nominatim" });
    expect(updates[0]!.patch).not.toHaveProperty("latitude");
    expect(updates[0]!.patch).not.toHaveProperty("longitude");
  });

  it("provedor que lança exceção pede retry sem tocar no banco", async () => {
    const updates: ChamadaDeUpdate[] = [];
    const admin = fakeAdmin({}, updates);
    const geocodificar = vi.fn().mockRejectedValue(new Error("timeout"));

    const r = await geocodificarLinha("org-1", "shipment_destination", DESTINO, { admin, geocodificar });

    expect(r.status).toBe("error");
    expect(r.detail).toContain("timeout");
    expect(updates).toHaveLength(0);
  });

  it("pino manual é decisão humana: nenhuma consulta, nenhum update", async () => {
    const updates: ChamadaDeUpdate[] = [];
    const admin = fakeAdmin({}, updates);
    const geocodificar = vi.fn().mockResolvedValue(OK);

    const r = await geocodificarLinha(
      "org-1",
      "shipment_destination",
      { ...DESTINO, geo_fonte: "manual" },
      { admin, geocodificar },
    );

    expect(r.status).toBe("skipped");
    expect(geocodificar).not.toHaveBeenCalled();
    expect(updates).toHaveLength(0);
  });

  it("endereço incompleto nomeia o campo e não gasta requisição", async () => {
    const updates: ChamadaDeUpdate[] = [];
    const admin = fakeAdmin({}, updates);
    const geocodificar = vi.fn().mockResolvedValue(OK);

    const r = await geocodificarLinha(
      "org-1",
      "shipment_destination",
      { ...DESTINO, cidade: null, cep: null, endereco: null },
      { admin, geocodificar },
    );

    expect(r.status).toBe("skipped");
    expect(r.detail).toContain("cidade");
    expect(geocodificar).not.toHaveBeenCalled();
    expect(updates).toHaveLength(0);
  });

  it("destino só com 'Canoinhas/SC' é skipped sem chamar provedor nem gravar centroide", async () => {
    const updates: ChamadaDeUpdate[] = [];
    const admin = fakeAdmin({}, updates);
    const geocodificar = vi.fn().mockResolvedValue({
      estado: "ok" as const,
      latitude: -26.177,
      longitude: -50.39,
      precisao: "cidade" as const,
      provedor: "nominatim" as const,
    });

    const r = await geocodificarLinha(
      "org-1",
      "shipment_destination",
      {
        ...DESTINO,
        endereco: "Canoinhas/SC",
        numero: null,
        complemento: null,
        bairro: null,
        cidade: "Canoinhas",
        uf: "SC",
        cep: null,
      },
      { admin, geocodificar },
    );

    expect(r.status).toBe("skipped");
    expect(r.detail).toContain("logradouro");
    expect(geocodificar).not.toHaveBeenCalled();
    expect(updates).toHaveLength(0);
  });

  it("destino com 'Centro, Canoinhas/SC' também é skipped sem chamar provedor nem gravar centroide", async () => {
    const updates: ChamadaDeUpdate[] = [];
    const admin = fakeAdmin({}, updates);
    const geocodificar = vi.fn().mockResolvedValue({
      estado: "ok" as const,
      latitude: -26.177,
      longitude: -50.39,
      precisao: "cidade" as const,
      provedor: "nominatim" as const,
    });

    const r = await geocodificarLinha(
      "org-1",
      "shipment_destination",
      {
        ...DESTINO,
        endereco: "Centro, Canoinhas/SC",
        numero: null,
        complemento: null,
        bairro: "Centro",
        cidade: "Canoinhas",
        uf: "SC",
        cep: null,
      },
      { admin, geocodificar },
    );

    expect(r.status).toBe("skipped");
    expect(r.detail).toContain("logradouro");
    expect(geocodificar).not.toHaveBeenCalled();
    expect(updates).toHaveLength(0);
  });
});

describe("geocodificarLinha — contato é só cache", () => {
  it("grava em contacts e nunca em shipment_destinations", async () => {
    const updates: ChamadaDeUpdate[] = [];
    const admin = fakeAdmin({}, updates);
    const geocodificar = vi.fn().mockResolvedValue(OK);

    await geocodificarLinha(
      "org-1",
      "contact",
      {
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
      },
      { admin, geocodificar },
    );

    expect(updates).toHaveLength(1);
    expect(updates[0]!.tabela).toBe("contacts");
  });
});

describe("processarEventoDeGeocodificacao", () => {
  it("evento de destino lê a linha pelo org e id do evento", async () => {
    const updates: ChamadaDeUpdate[] = [];
    const admin = fakeAdmin({ shipment_destinations: DESTINO }, updates);
    const geocodificar = vi.fn().mockResolvedValue(OK);

    const r = await processarEventoDeGeocodificacao(
      {
        id: "evt-1",
        organization_id: "org-1",
        event_type: "shipment.geocode_requested",
        entity_id: "dest-1",
        attempts: 0,
      },
      { admin, geocodificar },
    );

    expect(r.status).toBe("ok");
    expect(updates[0]!.tabela).toBe("shipment_destinations");
  });

  it("evento sem entity_id é pulado", async () => {
    const admin = fakeAdmin({}, []);
    const r = await processarEventoDeGeocodificacao(
      {
        id: "evt-1",
        organization_id: "org-1",
        event_type: "shipment.geocode_requested",
        entity_id: null,
        attempts: 0,
      },
      { admin },
    );
    expect(r.status).toBe("skipped");
  });
});
