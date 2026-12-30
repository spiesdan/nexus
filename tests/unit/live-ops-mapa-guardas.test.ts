import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { agruparPinosLiveOps } from "@/lib/mapas/agrupar-live-ops";
import { inteiroSeguroParaMarcador } from "@/lib/mapas/marcadores";
import { escolherProvedor, mensagemDeDegradacao } from "@/lib/mapas/provedor";
import type { ParadaNoMapa } from "@/lib/mapas/renderizador-tipos";

function parada(id: string, cargaId: string, lat: number, lng: number, estado: ParadaNoMapa["estado"]): ParadaNoMapa {
  return { id, cargaId, ordem: 1, cliente: "Cliente", endereco: "Rua", lat, lng, estado };
}

describe("mapa Live Ops — agrupamento e seleção", () => {
  it("paradas da carga selecionada ficam todas soltas; as demais agrupam em zoom baixo", () => {
    const paradas = [
      parada("a1", "carga-a", -26.17, -50.39, "pendente"),
      parada("a2", "carga-a", -26.171, -50.391, "pendente"),
      parada("b1", "carga-b", -26.172, -50.392, "pendente"),
      parada("b2", "carga-b", -26.173, -50.393, "pendente"),
    ];
    const r = agruparPinosLiveOps(paradas, 8, new Set(), "carga-a");
    expect(r.soltas.filter((p) => p.cargaId === "carga-a")).toHaveLength(2);
    expect(r.grupos.some((g) => g.quantidade === 2)).toBe(true);
  });

  it("a próxima nunca entra em grupo e estado oculto fica fora do desenho", () => {
    const paradas = [
      parada("p1", "c1", -26.17, -50.39, "proxima"),
      parada("p2", "c1", -26.171, -50.391, "proxima"),
      parada("p3", "c1", -26.172, -50.392, "entregue"),
      parada("p4", "c1", -26.173, -50.393, "pendente"),
    ];
    const r = agruparPinosLiveOps(paradas, 8, new Set(["entregue"]), null);
    expect(r.soltas.filter((p) => p.estado === "proxima")).toHaveLength(2);
    expect(r.soltas.some((p) => p.estado === "entregue")).toBe(false);
    expect(r.grupos.every((g) => g.piorEstado !== "proxima")).toBe(true);
  });

  it("com projeção em pixels, pinos a menos de 84 px viram grupo e os distantes ficam soltos", () => {
    const paradas = [
      parada("a1", "c1", -26.17, -50.39, "pendente"),
      parada("a2", "c1", -26.171, -50.391, "entregue"),
      parada("b1", "c2", -26.3, -50.5, "pendente"),
    ];
    const projecao: Record<string, { x: number; y: number }> = {
      a1: { x: 100, y: 100 },
      a2: { x: 130, y: 120 },
      b1: { x: 400, y: 300 },
    };
    const r = agruparPinosLiveOps(paradas, 12, new Set(), null, (p) => projecao[p.id]!);
    expect(r.grupos).toHaveLength(1);
    expect(r.grupos[0]!.quantidade).toBe(2);
    expect(r.soltas.map((p) => p.id)).toEqual(["b1"]);
  });

  it("em zoom alto (≥11) nada é agrupado", () => {
    const paradas = [
      parada("a1", "c1", -26.17, -50.39, "pendente"),
      parada("a2", "c1", -26.171, -50.391, "pendente"),
    ];
    const r = agruparPinosLiveOps(paradas, 12, new Set(), null);
    expect(r.grupos).toEqual([]);
    expect(r.soltas).toHaveLength(2);
  });
});

describe("mapa Live Ops — provedor e fallback (G2)", () => {
  it("sem chave do Google degrada automaticamente para OpenFreeMap e depois OSM", () => {
    const semChave = escolherProvedor({ chaveGoogle: "" });
    expect(semChave.provedor.id).toBe("openfreemap");
    expect(semChave.principal).toBe(false);
    expect(mensagemDeDegradacao(semChave)).toMatch(/modo simplificado/i);
    const osm = escolherProvedor({ chaveGoogle: "", disponivel: { openfreemap: false } });
    expect(osm.provedor.id).toBe("osm");
    expect(osm.motivoDeDegradacao).toBe("chave_ausente");
    const comChave = escolherProvedor({ chaveGoogle: "chave-de-teste" });
    expect(comChave.provedor.id).toBe("google");
    expect(comChave.principal).toBe(true);
    const quota = escolherProvedor({ chaveGoogle: "chave-de-teste", tetoDeQuotaAtingido: true });
    expect(quota.provedor.id).toBe("openfreemap");
    expect(quota.motivoDeDegradacao).toBe("teto_de_quota");
  });
});

describe("guardas da prévia F1 (F1.9/F1.QA9/F1.QA10)", () => {
  const RAIZ = process.cwd();
  const arquivos = [
    "app/app/expedicao/preview/page.tsx",
    "app/app/expedicao/preview/_cliente.tsx",
    "components/expedicao/live-ops/DetalheCarga.tsx",
    "components/expedicao/live-ops/MapaLiveOps.tsx",
    "lib/expedicao/live-ops/contrato.ts",
    "lib/expedicao/live-ops/fixtures.ts",
    "lib/expedicao/live-ops/fonte.ts",
    "lib/expedicao/live-ops/fonte-api.ts",
    "lib/expedicao/live-ops/formato.ts",
    "lib/expedicao/live-ops/preview.ts",
    "lib/mapas/provedor.ts",
    "lib/mapas/tokens-mapa.ts",
    "lib/mapas/marcadores.ts",
    "lib/mapas/agrupar-live-ops.ts",
    "lib/mapas/renderizador-tipos.ts",
    "lib/mapas/renderizador-maplibre.ts",
    "lib/mapas/renderizador-google.ts",
  ];
  const textos = new Map(
    arquivos.map((rel) => [rel, fs.readFileSync(path.join(RAIZ, rel), "utf8")] as const),
  );

  it("nenhum hex solto em componente/lib novo: cor vem dos tokens --map-*", () => {
    for (const [rel, texto] of textos) {
      const hexes = texto.match(/(?<![\w])#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?![\w])/g) ?? [];
      expect(hexes, `${rel} tem hex solto: ${hexes.join(", ")}`).toEqual([]);
    }
  });

  it("zero lucide/react ou marca legada; Phosphor via lib/ui/icons", () => {
    for (const [rel, texto] of textos) {
      expect(texto, rel).not.toContain("lucide-react");
      expect(texto.toLowerCase(), rel).not.toContain("fleetbase");
    }
  });

  it("a prévia é somente leitura: nenhuma chamada de escrita (POST/PATCH/PUT/DELETE/supabase)", () => {
    for (const [rel, texto] of textos) {
      expect(texto, rel).not.toMatch(/\bmethod\s*:\s*["'](POST|PATCH|PUT|DELETE)["']/i);
      expect(texto, rel).not.toContain("supabase");
      expect(texto, rel).not.toMatch(/\.(insert|upsert)\(/);
      expect(texto, rel).not.toMatch(/createAdminClient|service_role/);
    }
  });

  it("a rota exige a flag validada em lib/env.ts e redireciona motorista para Minhas entregas", () => {
    const page = textos.get("app/app/expedicao/preview/page.tsx")!;
    expect(page).toContain("if (!previewF1Habilitada(env.EXPEDICAO_F1_PREVIEW)) notFound();");
    expect(page).toContain("chaveGoogleMapa={env.EXPEDICAO_F1_GOOGLE_MAPS_BROWSER_KEY.trim()}");
    expect(page).toContain("lerOpcoesDaPrevia(await searchParams, env.EXPEDICAO_F1_FONTE)");
    expect(page).toContain('if (activeOrg.motorista === true) redirect("/app/expedicao");');
    expect(page).not.toContain("createAdminClient");
    const envTs = fs.readFileSync(path.join(RAIZ, "lib/env.ts"), "utf8");
    expect(envTs).toContain("EXPEDICAO_F1_PREVIEW: z.enum([\"0\", \"1\"]).optional().default(\"0\").catch(\"0\")");
    expect(envTs).toContain("EXPEDICAO_F1_GOOGLE_MAPS_BROWSER_KEY: z.string().optional().default(\"\")");
    expect(envTs).toContain('EXPEDICAO_F1_FONTE: z.enum(["api", "fixtures"]).optional().default("api").catch("api")');
    const exemplo = fs.readFileSync(path.join(RAIZ, ".env.example"), "utf8");
    expect(exemplo).toContain("EXPEDICAO_F1_PREVIEW=0");
    expect(exemplo).toContain("EXPEDICAO_F1_GOOGLE_MAPS_BROWSER_KEY=");
    expect(exemplo).toContain("EXPEDICAO_F1_FONTE=api");
    expect(exemplo).toContain("NUNCA use GOOGLE_MAPS_API_KEY");
  });

  it("condição (d): fixtures só no cliente da prévia; nenhum endpoint em app/api serve fixture", () => {
    const listarTs = (dir: string): string[] => {
      const saida: string[] = [];
      for (const entrada of fs.readdirSync(dir, { withFileTypes: true })) {
        const caminho = path.join(dir, entrada.name);
        if (entrada.isDirectory()) saida.push(...listarTs(caminho));
        else if (/\.(ts|tsx)$/.test(entrada.name)) saida.push(caminho);
      }
      return saida;
    };
    const api = listarTs(path.join(RAIZ, "app", "api"));
    expect(api.length).toBeGreaterThan(100);
    for (const arquivo of api) {
      const texto = fs.readFileSync(arquivo, "utf8");
      const rel = path.relative(RAIZ, arquivo);
      expect(texto, rel).not.toContain("live-ops/fixtures");
      expect(texto, rel).not.toContain("live-ops/fonte");
      expect(texto, rel).not.toContain("criarFonteFixtures");
    }
    const consumidores = [
      ...listarTs(path.join(RAIZ, "app")),
      ...listarTs(path.join(RAIZ, "components")),
    ]
      .filter((arquivo) => {
        const texto = fs.readFileSync(arquivo, "utf8");
        return texto.includes("live-ops/fixtures") || texto.includes("criarFonteFixtures");
      })
      .map((arquivo) => path.relative(RAIZ, arquivo))
      .sort();
    expect(consumidores).toEqual(["app/app/expedicao/preview/_cliente.tsx"]);
  });

  it("O-1: chave de navegador chega por prop do servidor; nenhum NEXT_PUBLIC_ de Google Maps no cliente", () => {
    for (const [rel, texto] of textos) {
      expect(texto, rel).not.toContain("NEXT_PUBLIC_GOOGLE_MAPS_API_KEY");
    }
    const mapa = textos.get("components/expedicao/live-ops/MapaLiveOps.tsx")!;
    expect(mapa).not.toContain("process.env");
    expect(mapa).toContain("chaveGoogleProp");
    expect(textos.get("app/app/expedicao/preview/_cliente.tsx")!).toContain("chaveGoogle={chaveGoogleMapa}");
  });

  it("O-3: marcador coage ordem/quantidade a número antes do innerHTML", () => {
    expect(inteiroSeguroParaMarcador(12)).toBe("12");
    expect(inteiroSeguroParaMarcador("7")).toBe("7");
    expect(inteiroSeguroParaMarcador(3.9)).toBe("3");
    expect(inteiroSeguroParaMarcador("3; alert(1)")).toBe("");
    expect(inteiroSeguroParaMarcador(null)).toBe("0");
    expect(inteiroSeguroParaMarcador("x")).toBe("");
    const marcadores = textos.get("lib/mapas/marcadores.ts")!;
    expect(marcadores).toContain("inteiroSeguroParaMarcador(dados.ordem)");
    expect(marcadores).not.toContain("${dados.ordem}");
    expect(marcadores).not.toContain("${quantidade}");
  });

  it("#1375: fonte real usa somente GET same-origin/no-store nos endpoints do #1371", () => {
    const api = textos.get("lib/expedicao/live-ops/fonte-api.ts")!;
    expect(api).toContain('const ENDPOINT_MAPA = "/api/v1/shipments/mapa";');
    expect(api).toContain("/api/v1/shipments/${encodeURIComponent(cargaId)}/timeline");
    expect(api).toContain('method: "GET"');
    expect(api).toContain('credentials: "same-origin"');
    expect(api).toContain('cache: "no-store"');
    expect(api).not.toMatch(/method\s*:\s*["'](POST|PATCH|PUT|DELETE)["']/i);
    expect(api).not.toContain("supabase");
    expect(api).not.toContain("createAdminClient");
    expect(api).not.toContain("service_role");
    expect(textos.get("app/app/expedicao/preview/_cliente.tsx")!).toContain("opcoes.fonte === \"api\" ? criarFonteApi()");
  });

  it("pinos mantêm o anel do pino nos dois renderizadores", () => {
    const marcadores = textos.get("lib/mapas/marcadores.ts")!;
    expect(marcadores).toContain("--map-pin-ring");
    expect(marcadores).toContain("paleta.pinRing");
    const maplibre = textos.get("lib/mapas/renderizador-maplibre.ts")!;
    expect(maplibre).toContain("criarElementoPino");
    expect(maplibre).toContain("routeSecondary");
    expect(maplibre).not.toMatch(/filter\s*:\s*["']invert/);
  });

  it("a prévia não altera a UI antiga: /app/expedicao segue com seu próprio arquivo", () => {
    const antiga = fs.readFileSync(path.join(RAIZ, "app/app/expedicao/page.tsx"), "utf8");
    expect(antiga).toContain("ExpedicaoClient");
    expect(antiga).not.toContain("LiveOpsPreview");
  });
});
