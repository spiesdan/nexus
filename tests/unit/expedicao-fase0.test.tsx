import fs from "node:fs";
import path from "node:path";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { criarClienteFase0, criarClienteHttp } from "@/lib/expedicao-bff/cliente";
import { ErroBff, erroDaResposta, mapearErroParaTela } from "@/lib/expedicao-bff/erros";
import {
  cargaPorIdFixture,
  cargaRespostaFixture,
  filtrarCargasFixture,
  listarCidadesFixture,
  VERSAO_FIXTURE_FASE0,
} from "@/lib/expedicao-bff/fixtures-fase0";
import { lerFontePublica, resolverFontePublica } from "@/lib/expedicao-bff/fonte-publica";
import { isPublicPath } from "@/lib/auth/public-paths";
import { SobreLicencas } from "@/components/expedicao/ajuda/sobre-licencas";

const RAIZ = process.cwd();
const ARQUIVOS_FASE0 = [
  "components/expedicao/common/faixa-amostra.tsx",
  "components/expedicao/live-ops/mesa-fase0.tsx",
  "components/expedicao/ajuda/sobre-licencas.tsx",
  "app/app/expedicao/fase0/page.tsx",
  "app/ajuda/sobre/page.tsx",
  "lib/expedicao-bff/contratos-fase0.ts",
  "lib/expedicao-bff/erros.ts",
  "lib/expedicao-bff/cliente.ts",
  "lib/expedicao-bff/fixtures-fase0.ts",
  "lib/expedicao-bff/fonte-publica.ts",
];
const ATRIBUICAO =
  "Derivado de Fleetbase/Fleet-Ops (copyright Fleetbase Pte Ltd. e autores), sob AGPL-3.0-or-later; não afiliado nem endossado pela Fleetbase.";

describe("P3-Fase 0 — contrato/fixture determinística", () => {
  it("fixture é determinística, rotulada e cobre os estados S-10", async () => {
    const a = cargaRespostaFixture();
    const b = cargaRespostaFixture();
    expect(a).toEqual(b);
    expect(a.fonte).toBe("fixture-fase0");
    expect(VERSAO_FIXTURE_FASE0).toBe("fase0-sintetica-v1");
    const semSinal = a.cargas.find((c) => c.id === "fase0-carga-002")!;
    expect(semSinal.ultima_posicao?.minutos_sem_sinal).toBeGreaterThanOrEqual(10);
    expect(semSinal.ultima_posicao?.sem_sinal).toBe(true);
    const comSinal = a.cargas.find((c) => c.id === "fase0-carga-001")!;
    expect(comSinal.ultima_posicao?.sem_sinal).toBe(false);
    const semPosicao = a.cargas.find((c) => c.id === "fase0-carga-003")!;
    expect(semPosicao.ultima_posicao).toBeNull();
    expect(cargaPorIdFixture("nao-existe")).toBeNull();

    const cliente = criarClienteFase0();
    await expect(cliente.listarMapa()).resolves.toMatchObject({ fonte: "fixture-fase0" });
    expect((await criarClienteFase0("vazio").listarMapa()).cargas).toEqual([]);
    await expect(criarClienteFase0("erro").listarMapa()).rejects.toMatchObject({
      codigo: "UPSTREAM_UNAVAILABLE",
    });
    await expect(criarClienteFase0("erro-rede").listarMapa()).rejects.toMatchObject({
      codigo: "NETWORK_ERROR",
    });
    expect(cargaRespostaFixture({ estado: "vazio" }).cargas).toEqual([]);
  });

  it("filtros operam só sobre a fixture (busca literal, status e cidade)", () => {
    const cargas = cargaRespostaFixture().cargas;
    expect(filtrarCargasFixture(cargas, { busca: "SIN-2B02", status: "todos", cidade: "" })).toHaveLength(1);
    expect(filtrarCargasFixture(cargas, { busca: "sorocaba", status: "queued", cidade: "Sorocaba" })).toHaveLength(1);
    expect(filtrarCargasFixture(cargas, { busca: "inexistente-xyz", status: "todos", cidade: "" })).toEqual([]);
    expect(listarCidadesFixture()).toContain("Campinas");
  });
});

describe("P3-Fase 0 — erros e cliente BFF", () => {
  it("mapeia 404 uniforme, 5xx e rede para os literais S-04/S-07", () => {
    const erro404 = erroDaResposta(404, { error: { code: "not_found", message: "id sigiloso" } });
    const tela404 = mapearErroParaTela(erro404);
    expect(tela404.titulo).toBe("Carga não encontrada");
    expect(tela404.descricao).not.toContain("sigiloso");
    expect(tela404.permiteTentarNovamente).toBe(false);

    const tela5xx = mapearErroParaTela(new ErroBff("UPSTREAM_UNAVAILABLE", "stack interna", 503));
    expect(tela5xx.titulo).toBe(
      "Não foi possível carregar as cargas agora. Tente novamente em instantes.",
    );
    expect(tela5xx.titulo).not.toMatch(/stack|503|http/i);
    expect(tela5xx.permiteTentarNovamente).toBe(true);

    const telaRede = mapearErroParaTela(new ErroBff("NETWORK_ERROR", "fetch failed", 0));
    expect(telaRede.titulo).toBe(
      "Não foi possível conectar ao serviço. Verifique sua conexão e tente novamente.",
    );
  });

  it("cliente HTTP é same-origin, sem Authorization/token e valida o envelope", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      expect(String(url)).toBe("/api/v1/expedicao-bff/mapa?busca=SIN-1&status=active");
      expect(init?.credentials).toBe("same-origin");
      expect(init?.cache).toBe("no-store");
      expect(JSON.stringify(init?.headers ?? {})).not.toMatch(/authorization|bearer|token/i);
      expect(String(url)).not.toMatch(/token|org_id/);
      return new Response(JSON.stringify({ data: cargaRespostaFixture() }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    const cliente = criarClienteHttp({ fetchImpl: fetchMock as unknown as typeof fetch });
    const resposta = await cliente.listarMapa({ busca: "SIN-1", status: "active" });
    expect(resposta.fonte).toBe("fixture-fase0");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(() => criarClienteHttp({ base: "https://zona.exemplo/api" })).toThrow(ErroBff);
  });
});

describe("P3-Fase 0 — Z3/Z5/Z8/L1 e S-13", () => {
  it("allowlist pública é exata para /ajuda/sobre", () => {
    expect(isPublicPath("/ajuda/sobre")).toBe(true);
    expect(isPublicPath("/ajuda/sobre/")).toBe(false);
    expect(isPublicPath("/ajuda/sobre/extra")).toBe(false);
    expect(isPublicPath("/ajuda")).toBe(false);
    expect(isPublicPath("/app/expedicao/fase0")).toBe(false);
  });

  it("fonte C-06 só aceita https configurado e nunca inventa URL", () => {
    expect(resolverFontePublica({})).toBeNull();
    expect(resolverFontePublica({ EXPEDICAO_CODIGO_FONTE_URL: "http://inseguro.exemplo" })).toBeNull();
    const fonte = resolverFontePublica({
      EXPEDICAO_CODIGO_FONTE_URL: "https://exemplo.invalid/nexus-expedicao/tree/abc1234",
      EXPEDICAO_VERSAO: "5.6.0",
      EXPEDICAO_COMMIT: "abc1234",
      EXPEDICAO_DATA_BUILD: "2026-12-27T03:00:00Z",
    });
    expect(fonte).toMatchObject({ versao: "5.6.0", commit: "abc1234" });

    // Leitor runtime do navegador (window.__PUBLIC_ENV__.FONTE_PUBLICA),
    // alimentado pelo <PublicEnvScript/> com o mesmo resolvedor do servidor.
    const win = window as unknown as { __PUBLIC_ENV__?: Record<string, unknown> };
    const anterior = win.__PUBLIC_ENV__;
    try {
      win.__PUBLIC_ENV__ = { FONTE_PUBLICA: fonte };
      expect(lerFontePublica()).toEqual(fonte);
      win.__PUBLIC_ENV__ = { FONTE_PUBLICA: null };
      expect(lerFontePublica()).toBeNull();
      win.__PUBLIC_ENV__ = {
        FONTE_PUBLICA: { ...fonte, url: "http://inseguro.invalid/repo" },
      };
      expect(lerFontePublica()).toBeNull();
    } finally {
      win.__PUBLIC_ENV__ = anterior;
    }
    const envScript = fs.readFileSync(path.join(RAIZ, "app/public-env-script.tsx"), "utf8");
    expect(envScript).toContain("FONTE_PUBLICA: resolverFontePublica(process.env)");
  });

  it("Sobre e licenças renderiza no servidor o <a href> literal e a atribuição exata", () => {
    const fonte = {
      url: "https://exemplo.invalid/nexus-expedicao/tree/abc1234",
      versao: "5.6.0",
      commit: "abc1234",
      data: "2026-12-27T03:00:00Z",
    };
    const html = renderToStaticMarkup(<SobreLicencas fonte={fonte} nomeDaMarca="Marca Exemplo" />);
    expect(html).toMatch(/<a[^>]+href="https:\/\/exemplo\.invalid\/nexus-expedicao\/tree\/abc1234"[^>]*>Código-fonte \(AGPL\)/);
    expect(html).toContain("Sobre e licenças");
    expect(html).toContain(ATRIBUICAO);
    expect(html).toContain("Não configurado");
    expect(html).toContain("Controlador e privacidade");
    expect(html).not.toMatch(/Nexus<\/strong>|Nexus como controlador/);

    const semConfig = renderToStaticMarkup(<SobreLicencas fonte={null} nomeDaMarca="Marca Exemplo" />);
    expect(semConfig).toContain("Código-fonte (AGPL): Não configurado");
    expect(semConfig).not.toMatch(/<a[^>]+href="https?:/);
  });

  it("S-13 tem o literal exato e está no topo e dentro do sheet", () => {
    const faixa = fs.readFileSync(path.join(RAIZ, "components/expedicao/common/faixa-amostra.tsx"), "utf8");
    const mesa = fs.readFileSync(path.join(RAIZ, "components/expedicao/live-ops/mesa-fase0.tsx"), "utf8");
    expect(faixa).toContain("Dados de exemplo: esta tela não mostra cargas reais.");
    expect(faixa).toContain("min-w-0 break-words");
    expect(mesa).toContain("<FaixaAmostra />");
    expect(mesa).not.toContain("pr-12");
    expect(mesa).toContain('data-testid="sheet-folga-fechar"');
    expect(mesa.match(/<FaixaAmostra\b/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
  });

  it("Z8/Z5: zero marca do fornecedor fora da linha exata e zero @fleetbase no repo", () => {
    // `Navigator` é case-sensitive: `navigator.onLine` é API do browser, não marca.
    const proibido = /Fleetbase|Fleet-Ops|Navigator|fleetbase\.io|@fleetbase/;
    for (const rel of ARQUIVOS_FASE0) {
      let texto = fs.readFileSync(path.join(RAIZ, rel), "utf8");
      if (rel.endsWith("sobre-licencas.tsx")) texto = texto.replace(ATRIBUICAO, "");
      expect(texto, `marca do fornecedor fora da exceção em ${rel}`).not.toMatch(proibido);
      expect(texto, `@fleetbase em ${rel}`).not.toMatch(new RegExp("@fleetbase", "i"));
    }
    const pkg = fs.readFileSync(path.join(RAIZ, "package.json"), "utf8");
    expect(pkg).not.toMatch(new RegExp("@fleetbase", "i"));
    const mesa = fs
      .readFileSync(path.join(RAIZ, "components/expedicao/live-ops/mesa-fase0.tsx"), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "");
    expect(mesa).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(mesa).not.toMatch(/shipment\.[a-z]/);
    // R-DS-04/F0-3: sem truncate em texto essencial e sem limiar fixo de sinal
    // no cliente (a condição vem do contrato sem_sinal).
    expect(mesa).not.toContain("truncate");
    expect(mesa).not.toMatch(/min\s*>=\s*10/);
    expect(mesa).toContain("sem_sinal");
    // S-11 persistente como faixa, não Badge de cabeçalho.
    expect(mesa).not.toMatch(/<Badge[^>]*data-testid="mapa-modo-simplificado"/);
    expect(mesa).toContain('role="note"');
  });

  it("a rota fase0 não é linkada no menu", () => {
    const registry = fs.readFileSync(path.join(RAIZ, "lib/navigation/registry.ts"), "utf8");
    expect(registry).not.toContain("/app/expedicao/fase0");
  });
});
