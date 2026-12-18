import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const ler = (p: string) => readFileSync(path.join(RAIZ, p), "utf8");
const MOTORISTA = ler("app/app/expedicao/[id]/_motorista.tsx");
const MAPA = ler("app/app/expedicao/[id]/_mapa-rota.tsx");

function bloco(fonte: string, inicio: string, fim: string): string {
  const i = fonte.indexOf(inicio);
  const j = fonte.indexOf(fim, i + inicio.length);
  expect(i, `marcador ausente: ${inicio}`).toBeGreaterThan(-1);
  expect(j, `marcador ausente: ${fim}`).toBeGreaterThan(i);
  return fonte.slice(i, j);
}

describe("cabine mobile — maximizar mapa e Ver ruas (invariantes de código)", () => {
  it("mantém UM MapaRota e UM mapa em tela cheia, sem recriar ao expandir", () => {
    expect(MOTORISTA.match(/<MapaRota\b/g)?.length).toBe(1);
    expect(MOTORISTA.match(/\{mapa\("100%", true\)\}/g)?.length).toBe(1);
    const render = bloco(MOTORISTA, '<div aria-hidden={paradaFocoAtual', "{telaDaParada &&");
    expect(render).toContain('<div className="absolute inset-0">{mapa("100%", true)}</div>');
    expect(render.slice(0, render.indexOf("{mapa(\"100%\", true)}"))).not.toContain("mapaExpandido");
    expect(MOTORISTA).toContain("const mapa = (altura: string, cheio: boolean) => (");
  });

  it("Ver ruas é só câmera: não chama OSRM/API, não liga navegação nem abre folha", () => {
    const verRuas = bloco(MOTORISTA, "function verRuas()", "function alternarMapa()");
    expect(verRuas).not.toMatch(/apiClient|fetch\(|navegar\(|setNavegacao|BottomSheet|\/api\//);
    expect(verRuas).toContain("minhaPosicao");
    expect(verRuas).toContain("proxima?.latitude");
    expect(verRuas).toContain('t("Ligue o GPS para ver as ruas.")');
    expect(verRuas).toContain("setFocoDeRua");
    expect(verRuas).toContain("setSeguir(true)");
    expect(verRuas).toContain("setSeguir(false)");
  });

  it("Ver ruas/zoom de rua usa piso 16, respeita reduced-motion e não recria o mapa", () => {
    const foco = bloco(MAPA, '// "Ver ruas": foco de câmera', "/**\n   * CLICAR NA LISTA");
    expect(foco).toContain("Math.max(m.getZoom(), 16)");
    expect(foco).toContain("prefers-reduced-motion");
    expect(foco).toContain("m.jumpTo");
    expect(foco).toContain("m.easeTo");
    expect(foco).not.toMatch(/new lib\.Map|apiClient|fetch\(/);
    // O modo "seguindo você" (navegação) converge para o mesmo piso de rua.
    expect(MAPA).toMatch(/if \(seguindo && mot\)[\s\S]{0,180}Math\.max\(m\.getZoom\(\), 16\)/);
    expect(MAPA).toContain("estiloOsm()");
    expect(MAPA.toLowerCase()).not.toContain("mapbox://");
    expect(MAPA.toLowerCase()).not.toContain("maptiler");
  });

  it("Ver rota inteira mantém a visão geral com maxZoom 14", () => {
    expect(MOTORISTA).toContain("maxZoomDoEnquadramento={14}");
    expect(MAPA).toContain("maxZoomDoEnquadramento = 14");
    const verRota = bloco(MOTORISTA, "function verRotaInteira()", "function setRecentrarNumero()");
    expect(verRota).toContain("setSeguir(false)");
    expect(verRota).toContain("setRecentrarNumero()");
  });

  it("expansão tem acessibilidade completa e estado local da carga", () => {
    expect(MOTORISTA).toContain('id="painel-parada"');
    expect(MOTORISTA).toContain('aria-controls="painel-parada"');
    expect(MOTORISTA).toContain("aria-expanded={mapaExpandido}");
    expect(MOTORISTA).toContain("Ampliar mapa e recolher o painel da parada");
    expect(MOTORISTA).toContain("Recolher mapa e mostrar o painel da parada");
    expect(MOTORISTA).toContain('t("Mapa ampliado.")');
    expect(MOTORISTA).toContain('t("Painel da parada restaurado.")');
    expect(MOTORISTA).toContain('data-testid="anuncio-mapa"');
    expect(MOTORISTA).toMatch(/cargaId,\s*expandido: false,\s*anuncio: ""/);
    // Alvos de 48px nos controles novos e de câmera.
    expect(MOTORISTA).toContain("h-12 min-h-12");
    expect(MOTORISTA).toContain("ArrowsOutSimple");
    expect(MOTORISTA).toContain("CaretDown");
    expect(MOTORISTA).toContain("Crosshair");
    expect(MOTORISTA).not.toContain("@phosphor-icons/react");
  });

  it("atribuição OSM fica visível e clicável nos dois estados, inclusive expandido", () => {
    const links = MOTORISTA.match(/https:\/\/www\.openstreetmap\.org\/copyright/g) ?? [];
    expect(links.length).toBeGreaterThanOrEqual(2);
    const osm = MOTORISTA.match(/© OpenStreetMap contributors/g) ?? [];
    expect(osm.length).toBeGreaterThanOrEqual(2);
    expect(MOTORISTA).toContain('rel="noopener noreferrer"');
    const render = bloco(MOTORISTA, "<div aria-hidden={paradaFocoAtual", "{telaDaParada &&");
    expect(render).toContain("OpenStreetMap contributors");
    // A pílula do expandido fica fora do painel compacto (sempre visível).
    expect(render).toContain("mapaExpandido ? (");
    expect(render).toContain("self-end");
    expect(MOTORISTA).toContain("min-h-11 items-center rounded-full border");
  });

  it("banner de rota nova e aviso ficam fora do condicional expandido/normal", () => {
    const topo = bloco(MOTORISTA, "const topo = (", "// ─── T3 · foco da parada");
    const condicional = topo.indexOf("{mapaExpandido ? (");
    const banner = topo.indexOf('data-testid="banner-rota-nova"');
    const aviso = topo.indexOf("{avisoAtualizacao ?");
    expect(condicional).toBeGreaterThan(-1);
    expect(banner).toBeGreaterThan(condicional);
    expect(aviso).toBeGreaterThan(banner);
    // Os botões do banner têm 48px de altura.
    const trechoBanner = topo.slice(banner, aviso);
    expect(trechoBanner.match(/h-12 min-h-12/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it("mantém o mapa único já coberto pelos gates de stacking e MapLibre", () => {
    expect(MOTORISTA).not.toContain("iframe");
    expect(MAPA).toContain("ResizeObserver");
    expect(MAPA).toContain("m.resize()");
    expect(MAPA).toContain("relative isolate z-0 overflow-hidden");
  });
});
