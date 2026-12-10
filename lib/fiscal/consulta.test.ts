import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { chaveLimpa, consultarNotaNaSefaz } from "./consulta";
import { controleDeConsultas } from "./politica-de-retry";

const CHAVE = "42261135233142000183550010000045761198194996";

const ctx = {
  ambiente: "producao",
  cnpj: "35233142000183",
  razao: "Empresa Teste LTDA",
  ie: "123456789",
  uf: "SP",
  certificadoPath: "certificado.pfx",
  senhaCertificado: "senha",
  caminhoDoCertificado: "/certs/org/certificado.pfx",
};

const ambienteOriginal = {
  url: process.env.FISCAL_SIDECAR_URL,
  secret: process.env.FISCAL_SIDECAR_SECRET,
};

beforeEach(() => {
  controleDeConsultas.resetar();
  process.env.FISCAL_SIDECAR_URL = "http://sidecar:8080";
  process.env.FISCAL_SIDECAR_SECRET = "segredo";
});

afterEach(() => {
  if (ambienteOriginal.url === undefined) delete process.env.FISCAL_SIDECAR_URL;
  else process.env.FISCAL_SIDECAR_URL = ambienteOriginal.url;
  if (ambienteOriginal.secret === undefined) delete process.env.FISCAL_SIDECAR_SECRET;
  else process.env.FISCAL_SIDECAR_SECRET = ambienteOriginal.secret;
  vi.unstubAllGlobals();
});

function sidecarResponde(corpo: unknown, status = 200): Record<string, unknown>[] {
  const corpos: Record<string, unknown>[] = [];
  vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
    corpos.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
    return new Response(JSON.stringify(corpo), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  });
  return corpos;
}

describe("chave da consulta", () => {
  it("aceita 44 dígitos e descarta máscara", () => {
    expect(chaveLimpa(CHAVE)).toBe(CHAVE);
    expect(chaveLimpa("4226 1135 2331 4200 0183 5500 1000 0045 7611 9819 4996")).toBe(CHAVE);
  });

  it("recusa chave com tamanho errado ou letras", () => {
    expect(chaveLimpa("123")).toBeNull();
    expect(chaveLimpa("4".repeat(43) + "X")).toBeNull();
    expect(chaveLimpa(null)).toBeNull();
  });
});

describe("consultarNotaNaSefaz", () => {
  it("nota autorizada: devolve cStat 100 e o protocolo de autorização", async () => {
    const corpos = sidecarResponde({
      ok: true,
      chave: CHAVE,
      cstat: "100",
      xmotivo: "Autorizado o uso da NF-e",
      protocolo: "242260527060630",
    });

    const r = await consultarNotaNaSefaz(ctx, CHAVE);

    expect(r).toMatchObject({
      ok: true,
      erro: null,
      cstat: "100",
      protocolo: "242260527060630",
    });
    expect(corpos[0]).toMatchObject({
      chave: CHAVE,
      certificado_arquivo: "/certs/org/certificado.pfx",
      certificado_senha: "senha",
      config: { ambiente: "producao", cnpj: "35233142000183", uf: "SP" },
    });
  });

  it("nota que não consta (217) é resultado, não falha", async () => {
    sidecarResponde({ ok: true, chave: CHAVE, cstat: "217", xmotivo: "Não consta", protocolo: "" });

    const r = await consultarNotaNaSefaz(ctx, CHAVE);

    expect(r.ok).toBe(true);
    expect(r.cstat).toBe("217");
    expect(r.protocolo).toBe("");
  });

  it("sidecar fora do ar vira ok:false, sem inventar estado", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new Error("ECONNREFUSED");
    });

    const r = await consultarNotaNaSefaz(ctx, CHAVE);

    expect(r).toMatchObject({ ok: false, cstat: null });
    expect(r.erro).toContain("inalcançável");
  });

  it("erro do sidecar não vaza payload: repassa só código e motivo", async () => {
    sidecarResponde(
      { ok: false, codigo: "CERT_NAO_LIDO", mensagem: "Arquivo de certificado não legível." },
      422,
    );

    const r = await consultarNotaNaSefaz(ctx, CHAVE);

    expect(r.ok).toBe(false);
    expect(r.erro).toBe("SEFAZ/sidecar [CERT_NAO_LIDO]: Arquivo de certificado não legível.");
  });

  it("656 é resposta: não retenta e devolve o cStat para quem agenda a espera", async () => {
    let chamadas = 0;
    vi.stubGlobal("fetch", async () => {
      chamadas++;
      return new Response(JSON.stringify({ ok: true, cstat: "656", xmotivo: "Consumo indevido" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const r = await consultarNotaNaSefaz(ctx, CHAVE);

    expect(chamadas).toBe(1);
    expect(r.cstat).toBe("656");
  });

  it("5xx de transporte retenta no máximo duas vezes e desiste", async () => {
    let chamadas = 0;
    vi.stubGlobal("fetch", async () => {
      chamadas++;
      return new Response(JSON.stringify({ ok: false }), { status: 503 });
    });

    const r = await consultarNotaNaSefaz(ctx, CHAVE);

    expect(chamadas).toBe(2);
    expect(r.ok).toBe(false);
  });

  it("chave inválida não chama o sidecar", async () => {
    const fetchEspiao = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetchEspiao);

    const r = await consultarNotaNaSefaz(ctx, "123");

    expect(r.ok).toBe(false);
    expect(r.erro).toContain("44 dígitos");
    expect(fetchEspiao).not.toHaveBeenCalled();
  });
});
