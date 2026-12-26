import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * F1.QA11 / F1.9 — papéis --map-* e --map-state-* nos dois temas.
 * Pinos/estado: texto branco ≥ 4,5:1. Rotas/estados contra --map-bg: ≥ 3:1.
 * Texto de rótulo do mapa: ≥ 4,5:1. Não há hex solto nos componentes do mapa
 * (a casca F1 ainda será implementada atrás de flag; aqui fixamos a fonte única).
 */
const CSS = fs.readFileSync(path.join(process.cwd(), "app", "globals.css"), "utf8");
function bloco(sel: string): Map<string, string> {
    const out = new Map<string, string>();
    const rx = new RegExp(`^${sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{`, "gm");
    for (const m of CSS.matchAll(rx)) {
        const ini = m.index ?? 0;
        const fim = CSS.indexOf("\n}", ini);
        for (const d of CSS.slice(ini, fim).matchAll(/^\s*(--[a-z0-9-]+)\s*:\s*([^;]+);/gim)) out.set(d[1]!, d[2]!.trim());
    }
    return out;
}
const root = bloco(":root");
const light = new Map([...root, ...bloco('[data-theme="light"]')]);
const dark = new Map([...root, ...bloco('[data-theme="dark"]')]);
const token = (map: Map<string, string>, nome: string) => {
    const v = map.get(nome);
    if (!v) throw new Error(`token ausente: ${nome}`);
    return v;
};
function lum(hex: string): number {
    const h = hex.replace("#", "");
    const c = [0, 2, 4].map((i) => {
        const v = parseInt(h.slice(i, i + 2), 16) / 255;
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
}
function contraste(a: string, b: string): number {
    const x = lum(a), y = lum(b);
    return Number(((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)).toFixed(2));
}
const ESTADOS = ["queued", "next", "active", "done", "issue"];
const MAP_TOKENS = [
    "bg", "road", "road-major", "water", "park", "label", "block", "route", "route-halo", "route-secondary",
    "state-queued", "state-next", "state-active", "state-done", "state-issue",
    "pin-ring", "pin-text", "attribution-bg",
];

describe("tokens de mapa F1 (claro/escuro)", () => {
    for (const [tema, mapa] of [["light", light], ["dark", dark]] as const) {
        it(`${tema}: todos os papéis --map-* existem`, () => {
            for (const t of MAP_TOKENS) expect(token(mapa, `--map-${t}`), `--map-${t}`).toBeTruthy();
            expect(token(mapa, "--map-pin-text")).toBe("#ffffff");
        });

        it(`${tema}: estados/pinos têm contraste ≥ 4,5:1 com texto branco e ≥ 3:1 contra --map-bg`, () => {
            for (const estado of ESTADOS) {
                const fill = token(mapa, `--map-state-${estado}`);
                expect(contraste(fill, token(mapa, "--map-pin-text")), `${estado} texto branco`).toBeGreaterThanOrEqual(4.5);
                expect(contraste(fill, token(mapa, "--map-bg")), `${estado} contra map-bg`).toBeGreaterThanOrEqual(3);
            }
        });

        it(`${tema}: rotas e rótulo do mapa passam o piso contra --map-bg`, () => {
            const bg = token(mapa, "--map-bg");
            expect(contraste(token(mapa, "--map-route"), bg), "route").toBeGreaterThanOrEqual(3);
            expect(contraste(token(mapa, "--map-route-secondary"), bg), "route-secondary").toBeGreaterThanOrEqual(3);
            expect(contraste(token(mapa, "--map-label"), bg), "label").toBeGreaterThanOrEqual(4.5);
        });

        it(`${tema}: rota secundária ≥3:1 e rótulo ≥4,5:1 contra TODAS as superfícies do mapa`, () => {
            const superficies = ["bg", "road", "road-major", "water", "park", "block"];
            for (const sup of superficies) {
                const fundo = token(mapa, `--map-${sup}`);
                expect(
                    contraste(token(mapa, "--map-route-secondary"), fundo),
                    `route-secondary sobre ${sup}`,
                ).toBeGreaterThanOrEqual(3);
                expect(
                    contraste(token(mapa, "--map-label"), fundo),
                    `label sobre ${sup}`,
                ).toBeGreaterThanOrEqual(4.5);
            }
        });

        it(`${tema}: anel do pino contrasta com os estados`, () => {
            const ring = token(mapa, "--map-pin-ring");
            for (const estado of ESTADOS) expect(contraste(ring, token(mapa, `--map-state-${estado}`))).toBeGreaterThanOrEqual(3);
        });
    }

    it("o escuro corrige o azul de fila (#5f7189) para passar nos dois pisos", () => {
        expect(token(dark, "--map-state-queued")).toBe("#5f7189");
        expect(contraste("#5f7189", "#ffffff")).toBeGreaterThanOrEqual(4.5);
        expect(contraste("#5f7189", token(dark, "--map-bg"))).toBeGreaterThanOrEqual(3);
    });

    it("as 18 pontes --color-map-* existem em @theme inline", () => {
        const tema = CSS.slice(CSS.indexOf("@theme inline"));
        for (const t of MAP_TOKENS) {
            const ponte = `--color-map-${t}: var(--map-${t});`;
            expect(tema, ponte).toContain(ponte);
        }
    });

    it("rota secundária: valores finais passam contra todas as superfícies", () => {
        expect(token(light, "--map-route-secondary")).toBe("#7d7a74");
        expect(token(dark, "--map-route-secondary")).toBe("#83888d");
        for (const [tema, mapa] of [["light", light], ["dark", dark]] as const) {
            const pior = Math.min(
                ...["bg", "road", "road-major", "water", "park", "block"].map((s) =>
                    contraste(token(mapa, "--map-route-secondary"), token(mapa, `--map-${s}`)),
                ),
            );
            expect(pior, `${tema} pior superfície`).toBeGreaterThanOrEqual(3);
        }
    });

    it("as duas bases claro e escuro declaram o mesmo conjunto de papéis de mapa", () => {
        const l = MAP_TOKENS.map((t) => `--map-${t}`).filter((k) => light.has(k));
        const d = MAP_TOKENS.map((t) => `--map-${t}`).filter((k) => dark.has(k));
        expect(l).toEqual(d);
        expect(l).toHaveLength(MAP_TOKENS.length);
    });
});
