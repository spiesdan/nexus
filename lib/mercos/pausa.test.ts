import { afterEach, describe, expect, it } from "vitest";

import {
  MERCOS_PAUSA_ESTADO,
  MERCOS_PAUSA_MOTIVO,
  MercosPausadoError,
  estadoDaPausaDoMercos,
  mercosPausado,
} from "./pausa";
import { enfileirarImportacaoMercos } from "./importacao";

describe("pausa oficial do Mercos", () => {
  afterEach(() => {
    delete process.env.MERCOS_PAUSADO;
  });

  it("ausente/vazio/desconhecido mantém pausado; só false/0/no/off reativa", () => {
    for (const valor of [undefined, null, "", "   ", "true", "1", "sim", "qualquer"]) {
      expect(mercosPausado(valor), `valor=${String(valor)}`).toBe(true);
    }
    for (const valor of ["false", "FALSE", "0", "nao", "não", "no", "off", " false "]) {
      expect(mercosPausado(valor), `valor=${String(valor)}`).toBe(false);
    }
  });

  it("estado nomeado para o health não é degradação", () => {
    expect(estadoDaPausaDoMercos()).toEqual({
      pausado: true,
      estado: "pausado_por_decisao_do_dono",
      motivo: "pausado por decisão do dono",
    });
    expect(MERCOS_PAUSA_ESTADO).toBe("pausado_por_decisao_do_dono");
    expect(MERCOS_PAUSA_MOTIVO).toBe("pausado por decisão do dono");
  });

  it("enfileirarImportacaoMercos recusa com MercosPausadoError sem tocar no banco", async () => {
    delete process.env.MERCOS_PAUSADO;
    const admin = new Proxy(
      {},
      {
        get() {
          throw new Error("admin não pode ser chamado quando pausado");
        },
      },
    );
    await expect(
      enfileirarImportacaoMercos(admin as never, {
        organizationId: "org-1",
        requestedBy: "user-1",
        origem: "manual",
      }),
    ).rejects.toBeInstanceOf(MercosPausadoError);
  });
});

describe("worker e compose mantêm a pausa persistente", () => {
  it("worker checa MERCOS_PAUSADO antes de reivindicar run e nomeia o estado no healthz", async () => {
    const { readFileSync } = await import("node:fs");
    const fonte = readFileSync("workers/mercos/main.mjs", "utf8");
    expect(fonte).toContain('process.env.MERCOS_PAUSADO');
    expect(fonte).toContain('"pausado_por_decisao_do_dono"');
    expect(fonte).toContain("if (PAUSADO)");
    expect(fonte).toMatch(/if \(PAUSADO\)[\s\S]*?return;/);
  });

  it("coletor não abre o Mercos quando pausado", async () => {
    const { readFileSync } = await import("node:fs");
    const fonte = readFileSync("workers/mercos/coletar.mjs", "utf8");
    expect(fonte).toContain("process.env.MERCOS_PAUSADO");
    expect(fonte).toMatch(/if \(PAUSADO\)[\s\S]*?process\.exit\(0\)/);
  });

  it("compose entrega MERCOS_PAUSADO com default pausado no app e no worker", async () => {
    const { readFileSync } = await import("node:fs");
    const compose = readFileSync("docker-compose.prod.yml", "utf8");
    const ocorrencias = compose.match(/MERCOS_PAUSADO: \$\{MERCOS_PAUSADO:-true\}/g) ?? [];
    expect(ocorrencias.length).toBeGreaterThanOrEqual(2);
    expect(readFileSync(".env.example", "utf8")).toMatch(/^MERCOS_PAUSADO=true$/m);
  });
});
