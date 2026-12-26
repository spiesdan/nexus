import { afterEach, describe, expect, it, vi } from "vitest";

const ORG_A = "0e0400aa-0000-4000-8000-0000000000a1";
const ORG_B = "0e0400aa-0000-4000-8000-0000000000b1";
const COMPANY_A = "0e0400aa-2222-4000-8000-0000000000a1";
const COMPANY_B = "0e0400aa-2222-4000-8000-0000000000b1";
const SEGREDO = "segredo-gate-publicacao-sintetico-0001-abcdef";

async function modulo() {
  return import("@/lib/expedicao-bff/gate-publicacao");
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  vi.unstubAllGlobals();
});

describe("C-08: gate de publicação fail-closed", () => {
  it("complemento indisponível ou resposta nula → 503 (nunca libera por omissão)", async () => {
    const { avaliarGatePublicacao } = await modulo();
    for (const entrada of [
      { acao: "publicar" as const, pendencias: [], complementoDisponivel: false },
      { acao: "publicar" as const, pendencias: null, complementoDisponivel: true },
      { acao: "despachar" as const, pendencias: null, complementoDisponivel: false },
    ]) {
      const r = avaliarGatePublicacao(entrada);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.status).toBe(503);
    }
  });

  it("pendência de regra → 422 estruturado; versão divergente → 409; zero pendência → ok", async () => {
    const { avaliarGatePublicacao } = await modulo();
    const pendente = avaliarGatePublicacao({
      acao: "publicar",
      complementoDisponivel: true,
      pendencias: [
        {
          regra: "google_check",
          recurso: "destino-1",
          motivo: "Checagem Google pendente.",
          como_resolver: "Conclua a checagem do destino.",
        },
      ],
    });
    expect(pendente.ok).toBe(false);
    if (!pendente.ok) {
      expect(pendente.status).toBe(422);
      expect(pendente.codigo).toBe("gate_publicacao");
      expect(pendente.pendencias[0]?.regra).toBe("google_check");
    }

    const cas = avaliarGatePublicacao({
      acao: "publicar",
      complementoDisponivel: true,
      pendencias: [],
      versaoAtual: 3,
      versaoInformada: 2,
    });
    expect(cas.ok).toBe(false);
    if (!cas.ok) {
      expect(cas.status).toBe(409);
      expect(cas.codigo).toBe("state_conflict");
    }

    const ok = avaliarGatePublicacao({
      acao: "publicar",
      complementoDisponivel: true,
      pendencias: [],
      versaoAtual: 3,
      versaoInformada: 3,
    });
    expect(ok).toEqual({ ok: true });
  });

  it("grant assinado só vale para org/company/order/ação/versão e expira em ≤60 s", async () => {
    vi.stubEnv("EXPEDICAO_GATE_SIGNING_SECRET", SEGREDO);
    const { assinarAutorizacaoGate, validarAutorizacaoGate } = await modulo();
    const agora = 1_800_000_000;
    const { grant, exp } = assinarAutorizacaoGate({
      organizationId: ORG_A,
      companyUuid: COMPANY_A,
      orderId: "ordem-sintetica-1",
      acao: "publicar",
      versao: 3,
      agora,
    });
    expect(exp - agora).toBe(60);
    const esperado = {
      organizationId: ORG_A,
      companyUuid: COMPANY_A,
      orderId: "ordem-sintetica-1",
      acao: "publicar" as const,
      versao: 3,
      agora: agora + 10,
    };
    expect(validarAutorizacaoGate(grant, esperado)).toBe(true);
    expect(validarAutorizacaoGate(`${grant}x`, esperado)).toBe(false);
    expect(validarAutorizacaoGate(grant, { ...esperado, organizationId: ORG_B })).toBe(false);
    expect(validarAutorizacaoGate(grant, { ...esperado, companyUuid: COMPANY_B })).toBe(false);
    expect(validarAutorizacaoGate(grant, { ...esperado, orderId: "outra" })).toBe(false);
    expect(validarAutorizacaoGate(grant, { ...esperado, acao: "despachar" })).toBe(false);
    expect(validarAutorizacaoGate(grant, { ...esperado, versao: 4 })).toBe(false);
    expect(validarAutorizacaoGate(grant, { ...esperado, agora: exp })).toBe(false);
  });

  it("sem segredo ou segredo curto fecha o gate (lança/503), sem fallback", async () => {
    vi.stubEnv("EXPEDICAO_GATE_SIGNING_SECRET", "");
    const { assinarAutorizacaoGate, validarAutorizacaoGate } = await modulo();
    expect(() =>
      assinarAutorizacaoGate({
        organizationId: ORG_A,
        companyUuid: COMPANY_A,
        orderId: "o1",
        acao: "publicar",
        versao: 1,
      }),
    ).toThrow();
    expect(
      validarAutorizacaoGate("a.b", {
        organizationId: ORG_A,
        companyUuid: COMPANY_A,
        orderId: "o1",
        acao: "publicar",
        versao: 1,
      }),
    ).toBe(false);
    vi.unstubAllEnvs();
    vi.stubEnv("EXPEDICAO_GATE_SIGNING_SECRET", "curto");
    vi.resetModules();
    const mod2 = await modulo();
    expect(() =>
      mod2.assinarAutorizacaoGate({
        organizationId: ORG_A,
        companyUuid: COMPANY_A,
        orderId: "o1",
        acao: "publicar",
        versao: 1,
      }),
    ).toThrow();
  });

  it("verificador HTTP do complemento: sem URL/segredo → indisponível; resposta inválida → indisponível", async () => {
    vi.stubEnv("EXPEDICAO_GATE_COMPLEMENTO_URL", "");
    vi.stubEnv("EXPEDICAO_GATE_COMPLEMENTO_SECRET", "");
    const mod = await modulo();
    const semUrl = await mod.verificarComplementoGateHttp({
      organizationId: ORG_A,
      companyUuid: COMPANY_A,
      orderId: "o1",
      acao: "publicar",
      versaoInformada: 1,
    });
    expect(semUrl.complementoDisponivel).toBe(false);

    vi.unstubAllEnvs();
    vi.resetModules();
    vi.stubEnv("EXPEDICAO_GATE_COMPLEMENTO_URL", "https://complemento.example.invalid");
    vi.stubEnv("EXPEDICAO_GATE_COMPLEMENTO_SECRET", SEGREDO);
    const fetchOk = vi.fn(async () => ({
      ok: true,
      json: async () => ({ versao_atual: 2, pendencias: [] }),
    }));
    vi.stubGlobal("fetch", fetchOk);
    const mod2 = await modulo();
    const ok = await mod2.verificarComplementoGateHttp({
      organizationId: ORG_A,
      companyUuid: COMPANY_A,
      orderId: "o1",
      acao: "publicar",
      versaoInformada: 2,
    });
    expect(ok).toEqual({ complementoDisponivel: true, versaoAtual: 2, pendencias: [] });
    expect(fetchOk).toHaveBeenCalledWith(
      expect.any(URL),
      expect.objectContaining({ method: "POST", redirect: "error" }),
    );

    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false })));
    const mod3 = await modulo();
    const down = await mod3.verificarComplementoGateHttp({
      organizationId: ORG_A,
      companyUuid: COMPANY_A,
      orderId: "o1",
      acao: "publicar",
      versaoInformada: 2,
    });
    expect(down.complementoDisponivel).toBe(false);
  });
});
