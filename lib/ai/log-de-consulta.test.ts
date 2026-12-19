import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const info = vi.hoisted(() => vi.fn());
const warn = vi.hoisted(() => vi.fn());
const error = vi.hoisted(() => vi.fn());

vi.mock("@/lib/logger", () => ({
  logger: { info, warn, error, debug: vi.fn() },
}));

import {
  derivarPepperDoLogDeConsultas,
  hashDaConsulta,
  metadadosDaConsulta,
  PepperDeLogInvalidoError,
  registrarConsultaIA,
  resolverPepperDoLogDeConsultas,
} from "./log-de-consulta";

const SEGREDO = "segredo-interno-de-teste-32bytes";
const OUTRO_SEGREDO = "o".repeat(32);
const PEPPER = "p".repeat(44);
const CURTO = "x".repeat(31);
const ORIGINAL = { AI_QUERY_LOG_PEPPER: process.env.AI_QUERY_LOG_PEPPER, INTERNAL_SECRET: process.env.INTERNAL_SECRET };

beforeEach(() => {
  info.mockClear();
  warn.mockClear();
  error.mockClear();
  process.env.INTERNAL_SECRET = SEGREDO;
  delete process.env.AI_QUERY_LOG_PEPPER;
});

afterEach(() => {
  if (ORIGINAL.AI_QUERY_LOG_PEPPER === undefined) delete process.env.AI_QUERY_LOG_PEPPER;
  else process.env.AI_QUERY_LOG_PEPPER = ORIGINAL.AI_QUERY_LOG_PEPPER;
  if (ORIGINAL.INTERNAL_SECRET === undefined) delete process.env.INTERNAL_SECRET;
  else process.env.INTERNAL_SECRET = ORIGINAL.INTERNAL_SECRET;
});

describe("hashDaConsulta", () => {
  it("é determinístico para o mesmo texto e normaliza espaços", () => {
    const a = hashDaConsulta("  quero   estopa  ");
    const b = hashDaConsulta("quero estopa");
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).not.toContain("estopa");
  });

  it("muda com o pepper", () => {
    const a = hashDaConsulta("quero estopa");
    process.env.AI_QUERY_LOG_PEPPER = PEPPER;
    const b = hashDaConsulta("quero estopa");
    expect(a).not.toBe(b);
    expect(b).toBe(hashDaConsulta("quero estopa"));
  });

  it("derivação HKDF é estável entre processos (vetor fixo) e muda com o segredo", () => {
    expect(derivarPepperDoLogDeConsultas(SEGREDO)).toBe("TPafG0zRekIbUqsHzEVDyw2SkuYDA9GCt5ifBeMlmQI");
    expect(derivarPepperDoLogDeConsultas(SEGREDO)).not.toBe(derivarPepperDoLogDeConsultas(OUTRO_SEGREDO));
  });

  it("pepper explícito curto é rejeitado sem cair para o segredo", () => {
    process.env.AI_QUERY_LOG_PEPPER = CURTO;
    expect(() => resolverPepperDoLogDeConsultas({ explicito: CURTO, segredoInterno: SEGREDO })).toThrow(
      PepperDeLogInvalidoError,
    );
    expect(() => hashDaConsulta("qualquer")).toThrow(PepperDeLogInvalidoError);
  });

  it("INTERNAL_SECRET curto falha fechado apenas no registro", () => {
    process.env.INTERNAL_SECRET = "curto";
    expect(() => hashDaConsulta("qualquer")).toThrow(PepperDeLogInvalidoError);
    expect(
      registrarConsultaIA({
        texto: "texto sigiloso",
        organizationId: "11111111-1111-4111-8111-111111111111",
        role: "manager",
        feature: "o01",
      }),
    ).toBe(false);
    expect(info).not.toHaveBeenCalled();
    expect(JSON.stringify(info.mock.calls)).not.toContain("texto sigiloso");
  });
});

describe("metadadosDaConsulta", () => {
  it("só deixa sair chaves da allowlist — tentações de PII são ignoradas", () => {
    const meta = metadadosDaConsulta({
      organizationId: "11111111-1111-4111-8111-111111111111",
      userId: "user-1",
      role: "agent",
      feature: "o01",
      filtros: {
        entidade: "pedidos",
        de: "2026-12-01",
        ate: "2026-12-18",
        status: "faturado",
        limite: 10,
        // tudo abaixo é descartado
        pergunta: "qual o telefone da cliente Joana?",
        texto: "joana@example.com",
        body: "CPF 529.982.247-25",
        email: "joana@example.com",
        cpf: "52998224725",
        query: "telefone 11 99999-9999",
      } as never,
      resultCount: 3,
      topScore: null,
      threshold: null,
      modelId: null,
    });
    expect(meta).toEqual({
      organization_id: "11111111-1111-4111-8111-111111111111",
      user_id: "user-1",
      role: "agent",
      feature: "o01",
      filtros: {
        entidade: "pedidos",
        de: "2026-12-01",
        ate: "2026-12-18",
        status: "faturado",
        limite: 10,
      },
      result_count: 3,
      top_score: null,
      threshold: null,
    });
    const json = JSON.stringify(meta);
    for (const sentinela of ["Joana", "joana@example.com", "529.982.247-25", "52998224725", "99999-9999"]) {
      expect(json).not.toContain(sentinela);
    }
  });

  it("não deixa chave livre nem objeto aninhado em filtros", () => {
    const meta = metadadosDaConsulta({
      organizationId: "org",
      role: "viewer",
      feature: "o08",
      filtros: { pergunta: "segredo", nested: { a: 1 }, entidade: "titulos" },
    });
    expect(meta.filtros).toEqual({ entidade: "titulos" });
    expect(JSON.stringify(meta)).not.toContain("segredo");
  });
});

describe("registrarConsultaIA", () => {
  it("log é hash + metadados, nunca o texto cru", () => {
    process.env.AI_QUERY_LOG_PEPPER = PEPPER;
    const texto = "buscar cliente Joana joana@example.com CPF 529.982.247-25 telefone 11 99999-9999";
    const ok = registrarConsultaIA({
      texto,
      organizationId: "11111111-1111-4111-8111-111111111111",
      userId: "user-1",
      role: "manager",
      feature: "o01",
      filtros: { entidade: "clientes", limite: 5 },
      resultCount: 2,
    });
    expect(ok).toBe(true);
    expect(info).toHaveBeenCalledTimes(1);
    const [msg, ctx] = info.mock.calls[0] as [string, Record<string, unknown>];
    expect(msg).toBe("[ia.consulta]");
    expect(ctx.consulta_hash).toBe(hashDaConsulta(texto));
    expect(ctx.organization_id).toBe("11111111-1111-4111-8111-111111111111");
    expect(ctx.feature).toBe("o01");
    const bruto = JSON.stringify(info.mock.calls);
    expect(bruto).not.toContain("Joana");
    expect(bruto).not.toContain("joana@example.com");
    expect(bruto).not.toContain("529.982.247-25");
    expect(bruto).not.toContain("99999-9999");
    expect(bruto).not.toContain("buscar cliente");
  });
});
