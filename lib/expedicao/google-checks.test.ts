import { describe, expect, it } from "vitest";

import {
  avaliarGateGoogle,
  checkParaGate,
  type GoogleCheck,
  mensagemBloqueioGoogle,
  motivoBloqueioGoogle,
} from "./google-checks";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function check(destination_id: string, status: string, justificativa: string | null = null) {
  return { destination_id, status, justificativa_excecao: justificativa };
}

/** Registro completo como o banco devolve (todos os campos de evidência presentes). */
function checkCompleto(destination_id: string, overrides: Record<string, unknown> = {}) {
  return {
    destination_id,
    status: "confirmado",
    justificativa_excecao: null,
    empresa_consultada: "Empresa X",
    endereco_consultado: "Rua A, 10",
    resultado_nome: "Empresa X Ltda",
    latitude_google: -26.1,
    longitude_google: -50.3,
    fonte: "Google Maps (navegador)",
    url_ref: "https://www.google.com/maps/place/empresa-x",
    evidencia_path: "Shared/nexus-expedicao/check-google/88/empresa-x.png",
    evidencia_sha256: "a".repeat(64),
    checked_at: "2026-12-17T17:00:00.000Z",
    checked_by: "operador",
    ...overrides,
  };
}

describe("gate Google Maps (0388)", () => {
  it("destino sem checagem bloqueia como pendente", () => {
    const gate = avaliarGateGoogle([A], []);
    expect(gate.liberado).toBe(false);
    expect(gate.total).toBe(1);
    expect(gate.pendentes).toBe(1);
    expect(gate.bloqueios).toEqual([{ destination_id: A, status: "pendente", motivo: "sem_checagem" }]);
  });

  it("confirmado libera", () => {
    const gate = avaliarGateGoogle([A], [check(A, "confirmado")]);
    expect(gate.liberado).toBe(true);
    expect(gate.confirmados).toBe(1);
    expect(gate.bloqueios).toEqual([]);
  });

  it("confirmado com evidência real completa libera", () => {
    const gate = avaliarGateGoogle([A], [checkCompleto(A)]);
    expect(gate.liberado).toBe(true);
    expect(gate.bloqueios).toEqual([]);
  });

  it("confirmado com evidência incompleta (registro do banco) bloqueia como sem_evidencia", () => {
    const casos: Record<string, unknown>[] = [
      { empresa_consultada: null },
      { endereco_consultado: "  " },
      { resultado_nome: null },
      { latitude_google: null },
      { longitude_google: null },
      { url_ref: null, fonte: "Google Maps (navegador)" },
      { evidencia_path: null },
      { evidencia_sha256: null },
      { evidencia_sha256: "a".repeat(63) },
      { checked_at: null },
      { checked_by: null },
    ];
    for (const override of casos) {
      const gate = avaliarGateGoogle([A], [checkCompleto(A, override)]);
      expect(gate.liberado, JSON.stringify(override)).toBe(false);
      expect(gate.bloqueios[0]?.motivo, JSON.stringify(override)).toBe("sem_evidencia");
    }
  });

  it("confirmado aceita fonte com URL no lugar de url_ref", () => {
    const gate = avaliarGateGoogle(
      [A],
      [checkCompleto(A, { url_ref: null, fonte: "Google Maps https://www.google.com/maps/place/x" })],
    );
    expect(gate.liberado).toBe(true);
  });

  it("checkParaGate sempre expande a linha do banco e bloqueia confirmado sem evidência", () => {
    const linhaMinima = {
      destination_id: A,
      status: "confirmado",
      justificativa_excecao: null,
    } as GoogleCheck;
    const gate = avaliarGateGoogle([A], [checkParaGate(linhaMinima)]);
    expect(gate.liberado).toBe(false);
    expect(gate.bloqueios[0]?.motivo).toBe("sem_evidencia");
  });

  it("sem_ficha_google exige justificativa explícita", () => {
    const sem = avaliarGateGoogle([A], [check(A, "sem_ficha_google", null)]);
    expect(sem.liberado).toBe(false);
    expect(sem.bloqueios[0]?.motivo).toBe("sem_justificativa");
    expect(sem.sem_ficha_google).toBe(1);

    const com = avaliarGateGoogle([A], [check(A, "sem_ficha_google", "Empresa não tem ficha no Google Maps")]);
    expect(com.liberado).toBe(true);
    expect(com.sem_ficha_google).toBe(1);
  });

  it("divergente e erro bloqueiam sem decisão registrada e liberam com justificativa", () => {
    expect(avaliarGateGoogle([A], [check(A, "divergente")]).bloqueios[0]?.motivo).toBe(
      "decisao_nao_registrada",
    );
    expect(avaliarGateGoogle([A], [check(A, "erro")]).bloqueios[0]?.motivo).toBe(
      "decisao_nao_registrada",
    );
    const comDivergencia = avaliarGateGoogle(
      [A],
      [check(A, "divergente", "Endereço do Google é o vizinho; porteiro confirmou a entrega no 123")],
    );
    expect(comDivergencia.liberado).toBe(true);
    expect(comDivergencia.divergentes).toBe(1);
    expect(comDivergencia.bloqueios).toEqual([]);
  });

  it("pendente bloqueia mesmo com justificativa", () => {
    expect(avaliarGateGoogle([A], [check(A, "pendente", "vou ver depois")]).liberado).toBe(false);
    expect(motivoBloqueioGoogle(check(A, "pendente", "vou ver depois"))).toBe("pendente");
  });

  it("agrega vários destinos e ignora duplicados", () => {
    const gate = avaliarGateGoogle(
      [A, B, A],
      [check(A, "confirmado"), check(B, "sem_ficha_google", "sem ficha")],
    );
    expect(gate.total).toBe(2);
    expect(gate.confirmados).toBe(1);
    expect(gate.sem_ficha_google).toBe(1);
    expect(gate.liberado).toBe(true);
    expect(gate.bloqueios).toEqual([]);
    expect(mensagemBloqueioGoogle(gate)).toBe("Checagem Google Maps liberada.");
  });

  it("mensagem de bloqueio nomeia a quantidade de destinos", () => {
    const gate = avaliarGateGoogle([A, B], []);
    expect(gate.bloqueios).toHaveLength(2);
    expect(mensagemBloqueioGoogle(gate)).toContain("2 destino(s)");
  });
});
