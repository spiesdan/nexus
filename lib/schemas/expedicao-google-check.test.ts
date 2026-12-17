import { describe, expect, it } from "vitest";

import { googleCheckItemSchema } from "./expedicao";

const DEST = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const COMPLETO = {
  destination_id: DEST,
  status: "confirmado" as const,
  empresa_consultada: "Empresa X",
  endereco_consultado: "Rua A, 10, Mafra/SC",
  resultado_nome: "Empresa X Ltda",
  latitude_google: -26.1,
  longitude_google: -50.3,
  fonte: "Google Maps (navegador)",
  url_ref: "https://www.google.com/maps/place/empresa-x",
  evidencia_path: "Shared/nexus-expedicao/check-google/88/empresa-x.png",
  evidencia_sha256: "a".repeat(64),
  checked_at: "2026-12-17T17:00:00.000Z",
  checked_by: "operador",
};

describe("googleCheckItemSchema — confirmado exige evidência real completa", () => {
  it("aceita confirmado completo", () => {
    expect(googleCheckItemSchema.safeParse(COMPLETO).success).toBe(true);
  });

  it("recusa confirmado sem nenhuma evidência", () => {
    expect(googleCheckItemSchema.safeParse({ destination_id: DEST, status: "confirmado" }).success).toBe(
      false,
    );
  });

  it("recusa cada campo obrigatório ausente", () => {
    const obrigatorios = [
      "empresa_consultada",
      "endereco_consultado",
      "resultado_nome",
      "latitude_google",
      "longitude_google",
      "url_ref",
      "evidencia_path",
      "evidencia_sha256",
      "checked_at",
      "checked_by",
    ] as const;
    for (const campo of obrigatorios) {
      const sem = { ...COMPLETO } as Record<string, unknown>;
      delete sem[campo];
      const r = googleCheckItemSchema.safeParse(sem);
      expect(r.success, campo).toBe(false);
    }
  });

  it("aceita fonte com URL quando url_ref falta", () => {
    const { url_ref: _url, ...semUrl } = COMPLETO;
    const r = googleCheckItemSchema.safeParse({
      ...semUrl,
      fonte: "Google Maps https://www.google.com/maps/place/empresa-x",
    });
    expect(r.success).toBe(true);
  });

  it("sem_ficha_google continua exigindo justificativa e não exige evidência de confirmado", () => {
    expect(
      googleCheckItemSchema.safeParse({ destination_id: DEST, status: "sem_ficha_google" }).success,
    ).toBe(false);
    expect(
      googleCheckItemSchema.safeParse({
        destination_id: DEST,
        status: "sem_ficha_google",
        justificativa_excecao: "Empresa sem ficha no Google Maps; fallback endereço.",
      }).success,
    ).toBe(true);
  });
});
