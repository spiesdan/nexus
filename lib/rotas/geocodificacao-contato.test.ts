import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  mesmoEnderecoDoCadastro,
  propagarPinDoDestinoParaContato,
  type ContatoParaPropagar,
} from "./geocodificacao-contato";

const PATCH = {
  latitude: -25.2029133,
  longitude: -50.9906769,
  geo_status: "aproximado",
  geo_fonte: "aproximado:ibge-municipio",
  geo_em: "2026-12-16T12:00:00.000Z",
};

function contato(over: Partial<ContatoParaPropagar> = {}): ContatoParaPropagar {
  return {
    id: "c1",
    organization_id: "org1",
    logradouro: "RUA SAGY NAKED, 208",
    numero_end: "208",
    cidade: "Prudentópolis",
    uf: "PR",
    cep: "84400000",
    latitude: null,
    longitude: null,
    geo_status: "pendente",
    geo_fonte: null,
    geo_em: null,
    ...over,
  };
}

function fakeAdmin(linha: ContatoParaPropagar | null, updates: Record<string, unknown>[] = [], retorno = true) {
  return {
    from: () => ({
      select: () => {
        const filtro = {
          eq: () => filtro,
          maybeSingle: () => Promise.resolve({ data: linha, error: null }),
        };
        return filtro;
      },
      update: (patch: Record<string, unknown>) => {
        updates.push(patch);
        const filtro = {
          eq: () => filtro,
          is: () => filtro,
          select: () => Promise.resolve({ data: retorno ? [{ id: "c1" }] : [], error: null }),
        };
        return filtro;
      },
    }),
  } as unknown as SupabaseClient;
}

const DESTINO = {
  id: "d1",
  organization_id: "org1",
  contact_id: "c1",
  endereco: "RUA SAGY NAKED, 208, 208, VILA IGUAÇU, Prudentópolis/PR",
  numero: "208",
  cidade: "Prudentópolis",
  uf: "PR",
};

describe("propagação do pino do destino para o contato", () => {
  it("copia o pino quando o endereço do destino é o mesmo do cadastro", async () => {
    const updates: Record<string, unknown>[] = [];
    const r = await propagarPinDoDestinoParaContato(fakeAdmin(contato(), updates), DESTINO, PATCH);
    expect(r).toMatchObject({ atualizado: true, motivo: "ok", contato_id: "c1" });
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject(PATCH);
  });

  it("não copia quando o pedido tem outro endereço (destino prevalece)", async () => {
    const updates: Record<string, unknown>[] = [];
    const r = await propagarPinDoDestinoParaContato(
      fakeAdmin(contato({ numero_end: "999", logradouro: "OUTRA RUA, 999" }), updates),
      DESTINO,
      PATCH,
    );
    expect(r).toMatchObject({ atualizado: false, motivo: "endereco_diferente" });
    expect(updates).toHaveLength(0);
  });

  it("nunca desfaz pino manual/entrada nem rebaixa porta para aproximado", async () => {
    const updates: Record<string, unknown>[] = [];
    expect(
      await propagarPinDoDestinoParaContato(
        fakeAdmin(contato({ geo_fonte: "manual" }), updates),
        DESTINO,
        PATCH,
      ),
    ).toMatchObject({ atualizado: false, motivo: "pino_travado" });
    expect(
      await propagarPinDoDestinoParaContato(
        fakeAdmin(
          contato({ geo_status: "ok", geo_fonte: "nominatim:numero", latitude: -25.2, longitude: -50.99 }),
          updates,
        ),
        DESTINO,
        { ...PATCH, geo_status: "aproximado" },
      ),
    ).toMatchObject({ atualizado: false, motivo: "pino_melhor_no_contato" });
    expect(updates).toHaveLength(0);
  });

  it("conflito de CAS não conta como atualizado", async () => {
    const r = await propagarPinDoDestinoParaContato(fakeAdmin(contato(), [], false), DESTINO, PATCH);
    expect(r).toMatchObject({ atualizado: false, motivo: "cas_conflito" });
  });

  it("compara endereço normalizado e recusa cidade/UF/número divergentes", () => {
    expect(mesmoEnderecoDoCadastro(DESTINO, contato())).toBe(true);
    expect(mesmoEnderecoDoCadastro(DESTINO, contato({ cidade: "Imbituva" }))).toBe(false);
    expect(mesmoEnderecoDoCadastro(DESTINO, contato({ uf: "SC" }))).toBe(false);
    expect(mesmoEnderecoDoCadastro(DESTINO, contato({ numero_end: "209" }))).toBe(false);
  });
});
