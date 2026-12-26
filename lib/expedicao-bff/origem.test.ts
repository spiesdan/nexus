import { describe, expect, it, vi } from "vitest";

import { OrigemInvalidaError, ipPrivadoOuReservado, validarOrigemUrl } from "./origem";

/** R-1/T2-READY-01: origem_url só HTTPS pública, sem userinfo/SSRF. */
describe("validador de origem da zona (origem_url)", () => {
  it("bloqueia loopback, RFC1918, link-local/metadata, CGNAT, reservados e IPv6 privado", () => {
    for (const ip of [
      "0.0.0.0",
      "10.0.0.1",
      "10.255.255.254",
      "100.64.0.1",
      "127.0.0.1",
      "169.254.169.254",
      "172.16.0.1",
      "172.31.255.255",
      "192.0.2.10",
      "192.168.1.1",
      "198.18.0.1",
      "198.51.100.5",
      "203.0.113.9",
      "224.0.0.1",
      "240.0.0.1",
      "::",
      "::1",
      "fc00::1",
      "fd12:3456::1",
      "fe80::1",
      "ff02::1",
      "::ffff:127.0.0.1",
      "::ffff:7f00:1",
      "::ffff:169.254.169.254",
    ]) {
      expect(ipPrivadoOuReservado(ip), ip).toBe(true);
    }
  });

  it("aceita IP público e hostname que resolve só para IP público", async () => {
    expect(ipPrivadoOuReservado("93.184.216.34")).toBe(false);
    expect(ipPrivadoOuReservado("1.1.1.1")).toBe(false);
    expect(ipPrivadoOuReservado("2606:2800:220:1:248:1893:25c8:1946")).toBe(false);

    const literal = await validarOrigemUrl("https://93.184.216.34:8443/base");
    expect(literal.host).toBe("93.184.216.34");
    expect(literal.url.port).toBe("8443");

    const resolver = vi.fn(async () => ["93.184.216.34", "1.1.1.1"]);
    const porDns = await validarOrigemUrl("https://zona.example.invalid/api", { resolverDns: resolver });
    expect(resolver).toHaveBeenCalledWith("zona.example.invalid");
    expect(porDns.enderecos).toEqual(["93.184.216.34", "1.1.1.1"]);
  });

  it("recusa http, esquema exótico, userinfo, espaço, localhost e sufixos internos", async () => {
    const resolver = vi.fn(async () => ["93.184.216.34"]);
    for (const origem of [
      "http://zona.example.invalid",
      "ftp://zona.example.invalid",
      "https://user:pass@zona.example.invalid",
      "https://user@zona.example.invalid",
      "https://zona.example.invalid com espaco",
      "https://localhost",
      "https://app.localhost",
      "https://zona.local",
      "https://zona.internal",
      "https://metadata.google.internal",
      "https://127.0.0.1",
      "https://10.0.0.5",
      "https://169.254.169.254/latest/meta-data",
      "https://[::1]",
      "https://[fe80::1]",
      "https://[fc00::1]",
    ]) {
      await expect(validarOrigemUrl(origem, { resolverDns: resolver }), origem).rejects.toBeInstanceOf(
        OrigemInvalidaError,
      );
    }
  });

  it("recusa hostname que resolve para IP privado/metadata, DNS vazio ou falho", async () => {
    for (const respostas of [["10.0.0.1"], ["93.184.216.34", "127.0.0.1"], ["169.254.169.254"], ["::1"], [], ["nao-ip"]]) {
      const resolver = vi.fn(async () => respostas);
      await expect(
        validarOrigemUrl("https://zona.example.invalid", { resolverDns: resolver }),
        JSON.stringify(respostas),
      ).rejects.toBeInstanceOf(OrigemInvalidaError);
    }
    const falha = vi.fn(async (): Promise<string[]> => {
      throw new Error("NXDOMAIN");
    });
    await expect(
      validarOrigemUrl("https://zona.example.invalid", { resolverDns: falha }),
    ).rejects.toBeInstanceOf(OrigemInvalidaError);
  });

  it("mantém motivo tipado sem vazar detalhe sensível na mensagem", async () => {
    try {
      await validarOrigemUrl("http://169.254.169.254/");
    } catch (e) {
      expect(e).toBeInstanceOf(OrigemInvalidaError);
      expect((e as OrigemInvalidaError).motivo).toBe("somente_https");
      expect((e as Error).message).not.toContain("169.254");
    }
  });
});
