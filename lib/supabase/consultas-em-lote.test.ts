import { describe, expect, it, vi } from "vitest";

import {
  coletarEmLotes,
  dividirEmLotes,
  IDS_POR_CONSULTA,
} from "./consultas-em-lote";

/**
 * O 414 MEDIDO EM PRODUÇÃO — o teste reproduz a URL.
 *
 * A lista de expedição montava `id=in.(...)` com todos os pedidos da org. Com
 * 300 ids a URL passa de 8 KB e o Kong responde 414; com 3 lotes de 100, cada
 * URL fica abaixo do teto. O caso "300 ids numa consulta só" tem que FALHAR no
 * tamanho — é o que prova que o teste pega a regressão.
 */
const CEU_DA_URL = 8_192;

function uuid(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

function urlCom(ids: string[]): string {
  return `https://projeto.supabase.co/rest/v1/commercial_orders?select=id&organization_id=eq.00000000-0000-4000-8000-000000000000&id=in.(${ids.join(",")})`;
}

describe("dividirEmLotes", () => {
  it("300 ids viram 3 lotes de 100, na ordem", () => {
    const ids = Array.from({ length: 300 }, (_, i) => uuid(i));
    const lotes = dividirEmLotes(ids);

    expect(lotes).toHaveLength(3);
    expect(lotes.map((l) => l.length)).toEqual([100, 100, 100]);
    expect(lotes.flat()).toEqual(ids);
  });

  it("a sobra vira o último lote (250 → 100/100/50)", () => {
    const lotes = dividirEmLotes(Array.from({ length: 250 }, (_, i) => uuid(i)));
    expect(lotes.map((l) => l.length)).toEqual([100, 100, 50]);
  });

  it("lista vazia não produz lote; tamanho inválido é erro", () => {
    expect(dividirEmLotes([])).toEqual([]);
    expect(() => dividirEmLotes([1], 0)).toThrow();
    expect(() => dividirEmLotes([1], 1.5)).toThrow();
  });

  it("300 ids numa URL só estouram o teto; cada lote de 100 não", () => {
    const ids = Array.from({ length: 300 }, (_, i) => uuid(i));

    // O defeito: sem fatiar, a URL passa de 8 KB (o 414 de produção).
    expect(urlCom(ids).length).toBeGreaterThan(CEU_DA_URL);

    // O conserto: nenhuma URL fatiada se aproxima do teto.
    for (const lote of dividirEmLotes(ids)) {
      expect(lote).toHaveLength(IDS_POR_CONSULTA);
      expect(urlCom(lote).length).toBeLessThan(CEU_DA_URL);
    }
  });
});

describe("coletarEmLotes", () => {
  it("consulta cada lote e junta os resultados sem repetir nem perder", async () => {
    const ids = Array.from({ length: 300 }, (_, i) => uuid(i));
    const buscar = vi.fn(async (lote: string[]) => ({
      data: lote.map((id) => ({ id })),
      error: null,
    }));

    const resultado = await coletarEmLotes(ids, buscar);

    expect(buscar).toHaveBeenCalledTimes(3);
    for (const [lote] of buscar.mock.calls) {
      expect(lote.length).toBeLessThanOrEqual(IDS_POR_CONSULTA);
    }
    expect(resultado.error).toBeNull();
    expect(resultado.data.map((r) => r.id)).toEqual(ids);
  });

  it("erro em um lote devolve lista vazia e o erro (nada de merge parcial)", async () => {
    const ids = Array.from({ length: 300 }, (_, i) => uuid(i));
    const buscar = vi.fn(async (lote: string[], indice = 0) => ({
      data: lote.map((id) => ({ id })),
      error: indice === 1 ? { message: "414" } : null,
    }));

    let chamada = 0;
    const resultado = await coletarEmLotes(ids, (lote) => buscar(lote, chamada++));

    expect(resultado.data).toEqual([]);
    expect(resultado.error).toEqual({ message: "414" });
  });

  it("lista vazia não faz consulta", async () => {
    const buscar = vi.fn(async () => ({ data: [], error: null }));
    const resultado = await coletarEmLotes([], buscar);
    expect(buscar).not.toHaveBeenCalled();
    expect(resultado).toEqual({ data: [], error: null });
  });
});
