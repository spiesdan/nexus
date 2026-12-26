import { createHmac } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ORG_A = "0e0399aa-0000-4000-8000-0000000000a1";
const ORG_B = "0e0399aa-0000-4000-8000-0000000000b1";
const CHAVE = Buffer.alloc(32, 9).toString("base64");
const SEGREDO = "segredo-sintetico-hmac-0123456789abcdef";

function assinar(segredo: string, t: number, corpo: string): string {
  const v1 = createHmac("sha256", segredo).update(`${t}.${corpo}`).digest("hex");
  return `t=${t},v1=${v1}`;
}

describe("assinatura X-Fleetbase-Signature (C-05)", () => {
  it("aceita t/v1 válidos sobre o corpo bruto e respeita a janela de 300 s", async () => {
    const { verificarAssinaturaFleetbase } = await import("@/lib/expedicao-bff/webhook");
    const corpo = '{"id":"evt-1","event":"manifest.published"}';
    const agora = 1_800_000_000;
    const cabecalho = assinar(SEGREDO, agora, corpo);

    expect(verificarAssinaturaFleetbase({ cabecalho, corpo, segredo: SEGREDO, agoraEmSegundos: agora })).toEqual({
      ok: true,
      timestamp: agora,
    });
    // borda exata de 300 s ainda vale; 301 s não.
    expect(
      verificarAssinaturaFleetbase({
        cabecalho,
        corpo,
        segredo: SEGREDO,
        agoraEmSegundos: agora + 300,
      }).ok,
    ).toBe(true);
    expect(
      verificarAssinaturaFleetbase({
        cabecalho,
        corpo,
        segredo: SEGREDO,
        agoraEmSegundos: agora + 301,
      }),
    ).toEqual({ ok: false, motivo: "timestamp_fora_da_janela" });
    expect(
      verificarAssinaturaFleetbase({
        cabecalho,
        corpo,
        segredo: SEGREDO,
        agoraEmSegundos: agora - 301,
      }),
    ).toEqual({ ok: false, motivo: "timestamp_fora_da_janela" });
  });

  it("rejeita corpo adulterado, segredo errado, ausência de segredo/header e header malformado", async () => {
    const { verificarAssinaturaFleetbase } = await import("@/lib/expedicao-bff/webhook");
    const corpo = '{"id":"evt-2","event":"order.created"}';
    const agora = 1_800_000_000;
    const cabecalho = assinar(SEGREDO, agora, corpo);

    expect(
      verificarAssinaturaFleetbase({
        cabecalho,
        corpo: `${corpo} `,
        segredo: SEGREDO,
        agoraEmSegundos: agora,
      }),
    ).toEqual({ ok: false, motivo: "hmac_invalido" });
    expect(
      verificarAssinaturaFleetbase({
        cabecalho,
        corpo,
        segredo: "outro-segredo",
        agoraEmSegundos: agora,
      }),
    ).toEqual({ ok: false, motivo: "hmac_invalido" });
    expect(
      verificarAssinaturaFleetbase({ cabecalho, corpo, segredo: "", agoraEmSegundos: agora }),
    ).toEqual({ ok: false, motivo: "segredo_ausente" });
    expect(
      verificarAssinaturaFleetbase({ cabecalho: null, corpo, segredo: SEGREDO, agoraEmSegundos: agora }),
    ).toEqual({ ok: false, motivo: "sem_assinatura" });
    expect(
      verificarAssinaturaFleetbase({ cabecalho: "lixo", corpo, segredo: SEGREDO, agoraEmSegundos: agora }),
    ).toEqual({ ok: false, motivo: "formato_invalido" });
    expect(
      verificarAssinaturaFleetbase({
        cabecalho: `t=abc,v1=${"a".repeat(64)}`,
        corpo,
        segredo: SEGREDO,
        agoraEmSegundos: agora,
      }),
    ).toEqual({ ok: false, motivo: "formato_invalido" });
    expect(
      verificarAssinaturaFleetbase({
        cabecalho: `t=${agora},v1=nao-hex`,
        corpo,
        segredo: SEGREDO,
        agoraEmSegundos: agora,
      }),
    ).toEqual({ ok: false, motivo: "formato_invalido" });
    // alg none / v0 / v2 não são aceitos como fallback
    expect(
      verificarAssinaturaFleetbase({
        cabecalho: `t=${agora},v0=${"a".repeat(64)}`,
        corpo,
        segredo: SEGREDO,
        agoraEmSegundos: agora,
      }),
    ).toEqual({ ok: false, motivo: "formato_invalido" });
    expect(
      verificarAssinaturaFleetbase({
        cabecalho: `t=${agora},v1=${"a".repeat(64)},alg=none`,
        corpo,
        segredo: SEGREDO,
        agoraEmSegundos: agora,
      }),
    ).toEqual({ ok: false, motivo: "hmac_invalido" });
  });

  it("aceita múltiplos v1 quando um deles confere (rotação) e rejeita t duplicado", async () => {
    const { lerAssinaturaFleetbase, verificarAssinaturaFleetbase } = await import(
      "@/lib/expedicao-bff/webhook"
    );
    const corpo = '{"id":"evt-3","event":"proof.captured"}';
    const agora = 1_800_000_000;
    const correto = createHmac("sha256", SEGREDO).update(`${agora}.${corpo}`).digest("hex");
    expect(
      verificarAssinaturaFleetbase({
        cabecalho: `t=${agora},v1=${"0".repeat(64)},v1=${correto}`,
        corpo,
        segredo: SEGREDO,
        agoraEmSegundos: agora,
      }).ok,
    ).toBe(true);
    expect(lerAssinaturaFleetbase(`t=${agora},t=${agora},v1=${correto}`)).toBeNull();
  });
});

describe("envelope mínimo e hash", () => {
  it("extrai id/event e o company_uuid declarado (só para conferir contra o mapa da org)", async () => {
    const { lerEnvelopeEvento } = await import("@/lib/expedicao-bff/webhook");
    const r = lerEnvelopeEvento(
      JSON.stringify({
        id: "evt-10",
        api_version: "v1",
        event: "manifest.published",
        data: { company_uuid: "outra-company", phone: "+55..." },
      }),
    );
    expect(r).toEqual({
      ok: true,
      evento: { id: "evt-10", event: "manifest.published", companyUuid: "outra-company" },
    });
    const semCompany = lerEnvelopeEvento(
      JSON.stringify({ id: "evt-11", event: "manifest.published", data: { phone: "+55..." } }),
    );
    expect(semCompany).toEqual({
      ok: true,
      evento: { id: "evt-11", event: "manifest.published", companyUuid: null },
    });
    expect(lerEnvelopeEvento("{")).toEqual({ ok: false });
    expect(lerEnvelopeEvento(JSON.stringify({ event: "x" }))).toEqual({ ok: false });
    expect(lerEnvelopeEvento(JSON.stringify({ id: "evt 1", event: "x" }))).toEqual({ ok: false });
    expect(lerEnvelopeEvento(JSON.stringify({ id: "evt-1" }))).toEqual({ ok: false });
  });

  it("hash do corpo e decisão de repetição", async () => {
    const { hashDoCorpo, decidirEventoRepetido } = await import("@/lib/expedicao-bff/webhook");
    const h1 = hashDoCorpo('{"a":1}');
    const h2 = hashDoCorpo('{"a":2}');
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    expect(h1).not.toBe(h2);
    expect(decidirEventoRepetido({ hashExistente: h1, hashRecebido: h1 })).toBe("replay");
    expect(decidirEventoRepetido({ hashExistente: h1, hashRecebido: h2 })).toBe("conflito");
  });
});

describe("material do endpoint de webhook", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("EXPEDICAO_CRED_AES_KEYS", JSON.stringify({ v1: CHAVE }));
    vi.stubEnv("EXPEDICAO_CRED_AES_KID", "v1");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("gera rota opaca (banco só vê hash) e segredo cifrado com AAD da org", async () => {
    const { gerarMaterialEndpointWebhook, hashDoTokenRota } = await import(
      "@/lib/expedicao-bff/webhook"
    );
    const { decifrarSegredo, deBytea } = await import("@/lib/expedicao-bff/cripto");
    const material = gerarMaterialEndpointWebhook({ organizationId: ORG_A });

    expect(material.rota).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(material.rotaTokenHash).toBe(hashDoTokenRota(material.rota));
    expect(material.rotaTokenHash).not.toContain(material.rota);
    expect(material.segredo).toMatch(/^[0-9a-f]{64}$/);
    expect(material.segredoCampos.cifrado).not.toContain(material.segredo);

    const segredo = decifrarSegredo(
      deBytea({
        cifrado: material.segredoCampos.cifrado,
        iv: material.segredoCampos.iv,
        tag: material.segredoCampos.tag,
        kid: material.segredoCampos.kid,
      }),
      ORG_A,
    );
    expect(segredo).toBe(material.segredo);
    expect(() =>
      decifrarSegredo(
        deBytea({
          cifrado: material.segredoCampos.cifrado,
          iv: material.segredoCampos.iv,
          tag: material.segredoCampos.tag,
          kid: material.segredoCampos.kid,
        }),
        ORG_B,
      ),
    ).toThrow();
  });

  it("aceita segredo existente na rotação (mesmo segredo, nova rota)", async () => {
    const { gerarMaterialEndpointWebhook } = await import("@/lib/expedicao-bff/webhook");
    const a = gerarMaterialEndpointWebhook({ organizationId: ORG_A });
    const b = gerarMaterialEndpointWebhook({ organizationId: ORG_A, segredoExistente: a.segredo });
    expect(b.segredo).toBe(a.segredo);
    expect(b.rota).not.toBe(a.rota);
    expect(b.rotaTokenHash).not.toBe(a.rotaTokenHash);
  });

  it("F-1: assinatura confere sobre Buffer de bytes brutos (inclusive não-UTF8)", async () => {
    const { verificarAssinaturaFleetbase, hashDoCorpo, lerEnvelopeEvento } = await import(
      "@/lib/expedicao-bff/webhook"
    );
    const bytes = Buffer.concat([
      Buffer.from('{"id":"evt-raw","event":"manifest.published","data":"'),
      Buffer.from([0xff, 0xfe]),
      Buffer.from('"}'),
    ]);
    const agora = 1_800_000_000;
    const v1 = createHmac("sha256", SEGREDO)
      .update(Buffer.from(`${agora}.`, "utf8"))
      .update(bytes)
      .digest("hex");
    expect(
      verificarAssinaturaFleetbase({
        cabecalho: `t=${agora},v1=${v1}`,
        corpo: bytes,
        segredo: SEGREDO,
        agoraEmSegundos: agora,
      }),
    ).toEqual({ ok: true, timestamp: agora });
    expect(hashDoCorpo(bytes)).toHaveLength(64);
    // bytes não-UTF8 não viram envelope válido (não passa por replacement char)
    expect(lerEnvelopeEvento(bytes)).toEqual({ ok: false });
  });
});
