/* eslint-disable @typescript-eslint/no-explicit-any -- transporte/sessão fake (teste) */
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * P4.2-09 — serviço servidor-a-servidor do BFF para a zona (`/v1/expedicao/**`).
 * Mede a fronteira: credencial da org só no servidor, allowlist fechada de
 * caminhos, query validada, envelope de resposta revalidado, 4xx de negócio
 * preservado e todo o resto (401/403/5xx/envelope estranho/sem conexão) em
 * 503 fail-closed. Nenhuma rede: transporte fake injetado.
 */

const ORG = "0a000000-0000-4000-8000-000000000001";
const COMPANY = "a0000000-0000-4000-8000-000000000001";
// Sintética montada por concatenação (sem entropia de segredo real).
const CRED = ["cred", "sintetica", "p4209", "0001"].join("-");

type Chamada = {
  method: string;
  caminho: string;
  headers: Record<string, string>;
  body?: Buffer;
};
type RespostaFake = { status: number; json: unknown };

const estado = vi.hoisted(() => ({
  conexaoErro: false,
  credencial: "x" as string | null,
  conexaoArgs: [] as string[][],
  chamadas: [] as Chamada[],
  resposta: { status: 200, json: { data: {} } } as RespostaFake,
}));

vi.mock("@/lib/expedicao-bff/cliente-zona", async (importOriginal) => {
  const real = (await importOriginal()) as Record<string, unknown>;
  return {
    ...real,
    carregarConexaoOrg: async (organizationId: string, companyEsperada?: string) => {
      estado.conexaoArgs.push([organizationId, companyEsperada ?? ""]);
      if (estado.conexaoErro) throw new Error("conexao indisponivel");
      return {
        organizationId,
        companyUuid: COMPANY,
        origemUrl: "https://zona.exemplo.test",
        credencial: estado.credencial,
      };
    },
  };
});

import {
  atualizarCategoriaSettingsP4209,
  atualizarFlagP4209,
  chamarZonaP4209,
  gerarRelatorioP4209,
  listarAuditoriaSettingsP4209,
  listarFlagsP4209,
  listarSettingsP4209,
  obterCategoriaSettingsP4209,
  P4209ErroZonaError,
  P4209IndisponivelError,
} from "@/lib/expedicao-bff/p4-2-09-settings";

const SESSAO = { organizationId: ORG, companyUuid: COMPANY };

const transporte = async (args: any) => {
  estado.chamadas.push({
    method: args.method,
    caminho: args.caminho,
    headers: args.headers,
    ...(args.body ? { body: args.body } : {}),
  });
  const r = estado.resposta;
  return {
    status: r.status,
    json: r.json,
    bytes: Buffer.from(JSON.stringify(r.json ?? null), "utf8"),
    headers: { "content-type": "application/json" },
  };
};
const resolverDns = async () => ["93.184.216.34"];
const OPTS = { transporte, resolverDns } as any;

beforeEach(() => {
  estado.conexaoErro = false;
  estado.credencial = CRED;
  estado.conexaoArgs.length = 0;
  estado.chamadas.length = 0;
  estado.resposta = { status: 200, json: { data: {} } };
});

describe("P4.2-09 serviço — caminhos, query e credencial da org", () => {
  it("GET settings usa a credencial da org da sessão como Bearer e valida org+company", async () => {
    estado.resposta = {
      status: 200,
      json: { data: { versao: "p4209-v1", categorias: {} }, meta: { gerado_em: "2026-12-31T12:00:00.000Z" } },
    };
    const r = await listarSettingsP4209(SESSAO, OPTS);
    expect(r).toEqual({
      data: { versao: "p4209-v1", categorias: {} },
      meta: { gerado_em: "2026-12-31T12:00:00.000Z" },
    });
    expect(estado.conexaoArgs).toEqual([[ORG, COMPANY]]);
    expect(estado.chamadas).toHaveLength(1);
    expect(estado.chamadas[0]!.method).toBe("GET");
    expect(estado.chamadas[0]!.caminho).toBe("/v1/expedicao/settings");
    expect(estado.chamadas[0]!.headers.authorization).toBe(`Bearer ${CRED}`);
    expect(estado.chamadas[0]!.body).toBeUndefined();
  });

  it("GET categoria valida o formato e chama somente /settings/{categoria}", async () => {
    estado.resposta = { status: 200, json: { data: { categoria: "mapa", rotulo: "Mapa", valores: {}, sobrescritos: [] } } };
    const r = await obterCategoriaSettingsP4209(SESSAO, "mapa", OPTS);
    expect(r.data).toEqual({ categoria: "mapa", rotulo: "Mapa", valores: {}, sobrescritos: [] });
    expect(r.meta).toBeUndefined();
    expect(estado.chamadas[0]!.caminho).toBe("/v1/expedicao/settings/mapa");
  });

  it("PUT settings envia só o objeto de valores (sem tenant) no corpo JSON", async () => {
    estado.resposta = {
      status: 200,
      json: {
        data: { categoria: "mapa", rotulo: "Mapa", valores: { provedor: "google" }, sobrescritos: ["provedor"] },
        meta: { alteracoes: { provedor: { antes: "openstreetmap", depois: "google" } }, alterado: true },
      },
    };
    const r = await atualizarCategoriaSettingsP4209(SESSAO, "mapa", { provedor: "google" }, OPTS);
    expect(r.meta).toEqual({
      alteracoes: { provedor: { antes: "openstreetmap", depois: "google" } },
      alterado: true,
    });
    const c = estado.chamadas[0]!;
    expect(c.method).toBe("PUT");
    expect(c.caminho).toBe("/v1/expedicao/settings/mapa");
    expect(c.headers["content-type"]).toBe("application/json");
    const corpo = JSON.parse(c.body!.toString("utf8"));
    expect(corpo).toEqual({ provedor: "google" });
    expect(Object.keys(corpo)).not.toContain("company_uuid");
    expect(c.body!.toString("utf8")).not.toContain(COMPANY);
  });

  it("PUT flag envia exatamente { habilitada } e valida o nome da flag", async () => {
    estado.resposta = {
      status: 200,
      json: {
        data: {
          flag: "p4_2_09_relatorios_settings",
          rotulo: "Relatórios/settings",
          habilitada: true,
          padrao: false,
          atualizada_em: "2026-12-31T12:00:00.000Z",
          alterada: true,
        },
      },
    };
    const r = await atualizarFlagP4209(SESSAO, "p4_2_09_relatorios_settings", true, OPTS);
    expect((r.data as Record<string, unknown>).alterada).toBe(true);
    const c = estado.chamadas[0]!;
    expect(c.method).toBe("PUT");
    expect(c.caminho).toBe("/v1/expedicao/flags/p4_2_09_relatorios_settings");
    expect(JSON.parse(c.body!.toString("utf8"))).toEqual({ habilitada: true });
  });

  it("GET flags e auditoria: query `limite` só quando informado e 1..200", async () => {
    estado.resposta = { status: 200, json: { data: [], meta: { versao: "p4209-v1" } } };
    await listarFlagsP4209(SESSAO, OPTS);
    expect(estado.chamadas[0]!.caminho).toBe("/v1/expedicao/flags");

    estado.chamadas.length = 0;
    estado.resposta = { status: 200, json: { data: [], meta: { total: 0 } } };
    await listarAuditoriaSettingsP4209(SESSAO, 50, OPTS);
    expect(estado.chamadas[0]!.caminho).toBe("/v1/expedicao/settings/auditoria?limite=50");

    estado.chamadas.length = 0;
    await listarAuditoriaSettingsP4209(SESSAO, null, OPTS);
    expect(estado.chamadas[0]!.caminho).toBe("/v1/expedicao/settings/auditoria");

    expect(() => listarAuditoriaSettingsP4209(SESSAO, 0, OPTS)).toThrow(P4209IndisponivelError);
    expect(() => listarAuditoriaSettingsP4209(SESSAO, 201, OPTS)).toThrow(P4209IndisponivelError);
  });

  it("GET relatórios monta a query de período validada e recusa tipo/data fora do contrato", async () => {
    estado.resposta = { status: 200, json: { data: { periodo: { de: "2026-12-01", ate: "2026-12-31" } } } };
    await gerarRelatorioP4209(
      SESSAO,
      "resumo",
      { de: "2026-12-01", ate: "2026-12-31" },
      OPTS,
    );
    expect(estado.chamadas[0]!.caminho).toBe(
      "/v1/expedicao/relatorios/resumo?de=2026-12-01&ate=2026-12-31",
    );

    estado.chamadas.length = 0;
    await gerarRelatorioP4209(SESSAO, "tentativas-entrega", {}, OPTS);
    expect(estado.chamadas[0]!.caminho).toBe("/v1/expedicao/relatorios/tentativas-entrega");

    estado.chamadas.length = 0;
    await gerarRelatorioP4209(SESSAO, "widgets-home", { ate: "2026-12-31" }, OPTS);
    expect(estado.chamadas[0]!.caminho).toBe("/v1/expedicao/relatorios/widgets-home?ate=2026-12-31");

    expect(() => gerarRelatorioP4209(SESSAO, "resumo", { de: "31/12/2026" }, OPTS)).toThrow(
      P4209IndisponivelError,
    );
    expect(() => gerarRelatorioP4209(SESSAO, "../../orders" as any, {}, OPTS)).toThrow(
      P4209IndisponivelError,
    );
  });

  it("allowlist fechada: caminho fora das 9 rotas e query malformada nunca chegam ao transporte", async () => {
    for (const caminho of [
      "/v1/orders",
      "/v1/expedicao/orders",
      "/v1/expedicao/settings/mapa/extra",
      "/v1/expedicao/settings/../orders",
      "/int/v1/expedicao/sso/exchange",
      "/v1/expedicao/relatorios/outro",
    ]) {
      await expect(chamarZonaP4209(SESSAO, { method: "GET", caminho }, OPTS)).rejects.toBeInstanceOf(
        P4209IndisponivelError,
      );
    }
    await expect(
      chamarZonaP4209(
        SESSAO,
        { method: "GET", caminho: "/v1/expedicao/settings/auditoria", query: { limite: "1&x=1" } },
        OPTS,
      ),
    ).rejects.toBeInstanceOf(P4209IndisponivelError);
    await expect(
      chamarZonaP4209(
        SESSAO,
        { method: "GET", caminho: "/v1/expedicao/settings/auditoria", query: { Limite: "1" } },
        OPTS,
      ),
    ).rejects.toBeInstanceOf(P4209IndisponivelError);
    expect(estado.chamadas).toHaveLength(0);
  });

  it("sem credencial da org ou conexão indisponível → 503 sem chamar a zona", async () => {
    estado.credencial = null;
    await expect(listarFlagsP4209(SESSAO, OPTS)).rejects.toBeInstanceOf(P4209IndisponivelError);
    estado.credencial = "   ";
    await expect(listarFlagsP4209(SESSAO, OPTS)).rejects.toBeInstanceOf(P4209IndisponivelError);
    estado.credencial = CRED;
    estado.conexaoErro = true;
    await expect(listarFlagsP4209(SESSAO, OPTS)).rejects.toBeInstanceOf(P4209IndisponivelError);
    expect(estado.chamadas).toHaveLength(0);
  });
});

describe("P4.2-09 serviço — envelope de resposta e erros", () => {
  it("4xx de negócio da zona são preservados (404/422/modulo_desativado com erros por campo)", async () => {
    estado.resposta = {
      status: 404,
      json: { error: "Flag desconhecida no catálogo.", codigo: "flag_desconhecida" },
    };
    await expect(
      atualizarFlagP4209(SESSAO, "p4_2_09_relatorios_settings", false, OPTS),
    ).rejects.toMatchObject({
      name: "P4209ErroZonaError",
      status: 404,
      corpo: { error: "Flag desconhecida no catálogo.", codigo: "flag_desconhecida" },
    });

    estado.resposta = {
      status: 422,
      json: {
        error: "Configuração inválida.",
        codigo: "configuracao_invalida",
        erros: { distancia_max_km: "Fora do intervalo permitido (1..2000)." },
      },
    };
    try {
      await atualizarCategoriaSettingsP4209(SESSAO, "mapa", { distancia_max_km: 9999 }, OPTS);
      throw new Error("deveria ter lançado");
    } catch (erro) {
      expect(erro).toBeInstanceOf(P4209ErroZonaError);
      const e = erro as P4209ErroZonaError;
      expect(e.status).toBe(422);
      expect(e.corpo).toEqual({
        error: "Configuração inválida.",
        codigo: "configuracao_invalida",
        erros: { distancia_max_km: "Fora do intervalo permitido (1..2000)." },
      });
    }

    estado.resposta = {
      status: 404,
      json: {
        error: "Módulo de relatórios desativado para a organização.",
        codigo: "modulo_desativado",
      },
    };
    await expect(gerarRelatorioP4209(SESSAO, "resumo", {}, OPTS)).rejects.toMatchObject({
      status: 404,
      corpo: { error: "Módulo de relatórios desativado para a organização.", codigo: "modulo_desativado" },
    });

    // Corpo real da zona para período > 92 dias: `erros.periodo` é INTEIRO
    // (RelatoriosSobDemanda.php:47). O 422 não pode virar 503 no BFF.
    estado.resposta = {
      status: 422,
      json: {
        error: "O período máximo é de 92 dias.",
        codigo: "periodo_muito_longo",
        erros: { periodo: 365 },
      },
    };
    try {
      await gerarRelatorioP4209(SESSAO, "resumo", { de: "2026-01-01", ate: "2026-12-31" }, OPTS);
      throw new Error("deveria ter lançado");
    } catch (erro) {
      expect(erro).toBeInstanceOf(P4209ErroZonaError);
      const e = erro as P4209ErroZonaError;
      expect(e.status).toBe(422);
      expect(e.corpo).toEqual({
        error: "O período máximo é de 92 dias.",
        codigo: "periodo_muito_longo",
        erros: { periodo: "365" },
      });
    }
  });

  it("401/403/5xx/erro fora do envelope → 503 fail-closed (nunca repassa detalhe da zona)", async () => {
    for (const resposta of [
      { status: 401, json: { error: "Unauthenticated.", codigo: "nao_autorizado" } },
      { status: 403, json: { error: "Token pessoal não autorizado.", codigo: "forbidden" } },
      { status: 500, json: { error: "Stack trace interna", codigo: "erro" } },
      { status: 302, json: { data: {} } },
      { status: 200, json: { data: {}, segredo: "vazou" } },
      { status: 200, json: { data: {}, meta: "texto" } },
      { status: 200, json: null },
      { status: 200, json: [] },
      { status: 422, json: { error: "x", codigo: "configuracao_invalida", extra: 1 } },
      { status: 422, json: { error: "x", codigo: "CODIGO MAIUSCULO" } },
      { status: 422, json: { error: "x", codigo: "configuracao_invalida", erros: { campo: { aninhado: 1 } } } },
      { status: 422, json: { error: "x", codigo: "configuracao_invalida", erros: { campo: [1, 2] } } },
      { status: 422, json: { error: "x", codigo: "configuracao_invalida", erros: { campo: null } } },
      { status: 422, json: { error: "x", codigo: "configuracao_invalida", erros: { campo: "" } } },
    ] as RespostaFake[]) {
      estado.resposta = resposta;
      await expect(listarSettingsP4209(SESSAO, OPTS)).rejects.toBeInstanceOf(P4209IndisponivelError);
    }
  });
});
