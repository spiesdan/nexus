import { describe, expect, it, vi } from "vitest";

import { cnpjDaConsulta, consultarAliquotaSn } from "./rfb-aliquotas";

function resposta(corpo: unknown, status = 200): Response {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("adaptador da API das alíquotas do Simples", () => {
  it("sem URL configurada, diz indisponível — e não inventa número", async () => {
    const r = await consultarAliquotaSn({
      cnpj: "12345678000199",
      competencia: "2027-01-01",
      // sem url: é o estado real até a Receita publicar o endpoint
    });
    expect(r.status).toBe("indisponivel");
  });

  it("consulta com CNPJ e competência e grava o que voltou", async () => {
    const fetchImpl = vi.fn(async () => resposta({ pIbsSn: 0.42, pCbsSn: 3.1 }));
    const r = await consultarAliquotaSn({
      cnpj: "12.345.678/0001-99",
      competencia: "2027-01-01",
      url: "https://api.exemplo/rfb/aliquotas",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(r).toEqual({ status: "ok", pIbsSn: 0.42, pCbsSn: 3.1 });
    const [alvo] = fetchImpl.mock.calls[0] as unknown as [URL];
    expect(String(alvo)).toContain("cnpj=12345678000199");
    expect(String(alvo)).toContain("competencia=2027-01");
  });

  it("aceita o envelope `aliquota`", async () => {
    const r = await consultarAliquotaSn({
      cnpj: "12345678000199",
      competencia: "2027-02-01",
      url: "https://api.exemplo/rfb/aliquotas",
      fetchImpl: (async () => resposta({ aliquota: { pIbsSn: "0.5", pCbsSn: "2.9" } })) as never,
    });
    expect(r).toEqual({ status: "ok", pIbsSn: 0.5, pCbsSn: 2.9 });
  });

  it("recusa resposta fora da faixa em vez de arredondar", async () => {
    const r = await consultarAliquotaSn({
      cnpj: "12345678000199",
      competencia: "2027-01-01",
      url: "https://api.exemplo/rfb/aliquotas",
      fetchImpl: (async () => resposta({ pIbsSn: 420, pCbsSn: 3.1 })) as never,
    });
    expect(r.status).toBe("erro");
  });

  it("HTTP de erro vira erro com o status, não exceção", async () => {
    const r = await consultarAliquotaSn({
      cnpj: "12345678000199",
      competencia: "2027-01-01",
      url: "https://api.exemplo/rfb/aliquotas",
      fetchImpl: (async () => resposta({}, 502)) as never,
    });
    expect(r).toEqual({ status: "erro", motivo: "A API respondeu 502.", httpStatus: 502 });
  });

  it("CNPJ inválido não vira consulta", async () => {
    const r = await consultarAliquotaSn({
      cnpj: "123",
      competencia: "2027-01-01",
      url: "https://api.exemplo/rfb/aliquotas",
    });
    expect(r.status).toBe("erro");
    expect(cnpjDaConsulta("12.345.678/0001-99")).toBe("12345678000199");
  });
});
