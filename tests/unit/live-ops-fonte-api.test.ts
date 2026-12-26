import { afterEach, describe, expect, it, vi } from "vitest";

import { criarFonteApi } from "@/lib/expedicao/live-ops/fonte-api";

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

function respostaJson(corpo: unknown, status = 200): Response {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => fetchMock.mockReset());

describe("fonte real (#1371) — GET /shipments/mapa e /[id]/timeline, sem escrita", () => {
  it("consulta /api/v1/shipments/mapa com filtros, GET same-origin no-store e achata envelope {data, meta}", async () => {
    fetchMock.mockResolvedValueOnce(
      respostaJson({
        data: {
          cargas: [{ id: "c1", numero: 9001 }],
          gps_sem_sinal_minutos: 12,
          gerado_em: "2026-12-26T08:00:00.000Z",
        },
        meta: { total: 3, pagina: 2, limite: 20, tem_mais: true, truncada: true },
      }),
    );
    const fonte = criarFonteApi();
    const r = await fonte.consultarMapa({
      status: "em_rota",
      busca: "ABC",
      cidade: "Canoinhas",
      equipe: "Ana",
      de: "2026-12-26",
      ate: "2026-12-26",
      pagina: 2,
      limite: 20,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(
      "/api/v1/shipments/mapa?status=em_rota&busca=ABC&cidade=Canoinhas&equipe=Ana&de=2026-12-26&ate=2026-12-26&pagina=2&limite=20",
    );
    expect(init).toMatchObject({
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
    expect(r.cargas).toHaveLength(1);
    expect(r.gps_sem_sinal_minutos).toBe(12);
    expect(r.gerado_em).toBe("2026-12-26T08:00:00.000Z");
    expect(r.meta).toEqual({ total: 3, pagina: 2, limite: 20, tem_mais: true, truncada: true });
  });

  it("consulta a timeline codificando o id e mapeando meta/ordem", async () => {
    fetchMock.mockResolvedValueOnce(
      respostaJson({
        data: {
          shipment_id: "c1",
          cobertura: { origens: ["auditoria", "event_log", "estado"] },
          eventos: [],
          lacunas: [],
        },
        meta: { tem_mais: false, limite: 100, ordem: "desc" },
      }),
    );
    const fonte = criarFonteApi();
    const r = await fonte.consultarTimeline("c/1", "desc");
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/v1/shipments/c%2F1/timeline?ordem=desc");
    expect(init).toMatchObject({ method: "GET", credentials: "same-origin", cache: "no-store" });
    expect(r.shipment_id).toBe("c1");
    expect(r.eventos).toEqual([]);
    expect(r.meta).toEqual({ tem_mais: false, limite: 100, ordem: "desc" });
  });

  it("P8: 4xx acionável preserva a mensagem do servidor; 5xx mostra cópia amigável (nunca a crua)", async () => {
    fetchMock.mockResolvedValueOnce(
      respostaJson({ error: { code: "validation_failed", message: "A data inicial não pode ser depois da data final." } }, 422),
    );
    await expect(criarFonteApi().consultarMapa({ de: "2026-12-27", ate: "2026-12-26" })).rejects.toThrow(
      "A data inicial não pode ser depois da data final.",
    );
    fetchMock.mockResolvedValueOnce(new Response("erro interno", { status: 500 }));
    await expect(criarFonteApi().consultarMapa({})).rejects.toThrow(
      "Não foi possível carregar as cargas agora. Tente novamente em instantes.",
    );
    fetchMock.mockResolvedValueOnce(
      respostaJson({ error: { code: "internal_error", message: "stack trace sensível do servidor" } }, 503),
    );
    await expect(criarFonteApi().consultarMapa({})).rejects.toThrow(
      "Não foi possível carregar as cargas agora. Tente novamente em instantes.",
    );
    fetchMock.mockResolvedValueOnce(
      respostaJson({ error: { code: "internal_error", message: "detalhe interno" } }, 500),
    );
    await expect(criarFonteApi().consultarTimeline("c1")).rejects.toThrow(
      "Não foi possível carregar as cargas agora. Tente novamente em instantes.",
    );
  });

  it("resposta fora do contrato (sem data) não passa silenciosamente", async () => {
    fetchMock.mockResolvedValueOnce(respostaJson({ ok: true }));
    await expect(criarFonteApi().consultarMapa({})).rejects.toThrow(/fora do contrato/);
    fetchMock.mockResolvedValueOnce(respostaJson({ data: { nada: true }, meta: {} }));
    await expect(criarFonteApi().consultarMapa({})).rejects.toThrow(/sem a lista de cargas/);
    fetchMock.mockResolvedValueOnce(respostaJson({ data: { eventos: null }, meta: {} }));
    await expect(criarFonteApi().consultarTimeline("c1")).rejects.toThrow(/sem eventos/);
  });

  it("nunca usa método mutante", async () => {
    fetchMock.mockResolvedValueOnce(
      respostaJson({
        data: { cargas: [], gps_sem_sinal_minutos: 15, gerado_em: "2026-12-26T08:00:00.000Z" },
        meta: { total: 0, pagina: 1, limite: 50, tem_mais: false, truncada: false },
      }),
    );
    await criarFonteApi().consultarMapa({});
    const init = fetchMock.mock.calls[0]![1] as RequestInit;
    expect(init.method).toBe("GET");
    expect(["POST", "PATCH", "PUT", "DELETE"]).not.toContain(init.method);
  });
});
