/**
 * Menu lateral shadcn na casca real (spec DESIGN-SIDEBAR-SHADCN §3/§6).
 *
 * Mede a dobra em 1440×900 e 1280×900, o rail, a gaveta mobile (390 e 320),
 * o breakpoint 1024/1023, alvos, overflow horizontal, foco visível e axe.
 * As capturas e medições vão para `.superpowers/evidence/sidebar/`.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import * as path from "node:path";

import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";

const EVIDENCE = path.join(process.cwd(), ".superpowers", "evidence", "sidebar");
mkdirSync(EVIDENCE, { recursive: true });

const sidebar = (page: Page) => page.getByRole("navigation", { name: "Navegação principal" });
const triggerDesktop = (page: Page, name: "Recolher menu" | "Expandir menu") =>
  page.locator(`[data-slot="sidebar"] button[aria-controls="sidebar-nav-desktop"][aria-label="${name}"]`);

test.describe.configure({ timeout: 180_000 });

test.describe("menu lateral shadcn na casca real", () => {
    test("mede dobra, rail, gaveta, breakpoint, alvos, foco, axe e captura", async ({ page, context }) => {
        const out: {
            capturas: string[];
            estados: Record<string, unknown>;
            axe: Record<string, unknown>;
        } = { capturas: [], estados: {}, axe: {} };

        await context.addCookies([{ name: "sidebar_collapsed", value: "0", domain: "localhost", path: "/" }]);
        await page.setViewportSize({ width: 1440, height: 900 });
        const creds = lerCreds();
        await loginComoAdmin(page, creds);
        await page.waitForURL(/\/app/);
        await page.goto("/app");
        await expect(sidebar(page)).toBeVisible();

        const setTheme = async (theme: "light" | "dark") => {
            await page.evaluate((t) => {
                document.documentElement.dataset.theme = t;
                document.documentElement.style.colorScheme = t;
            }, theme);
            await page.waitForTimeout(80);
        };

        const axe = async (name: string) => {
            // Mesma régua WCAG 2.0/2.1/2.2 AA do gate do repo (inclui todos os impactos,
            // não filtra por serious/critical); regras best-practice fora de WCAG, como
            // heading-order de páginas existentes, ficam fora do aceite do menu.
            const result = await new AxeBuilder({ page })
                .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
                .analyze();
            out.axe[name] = result.violations.map((v) => ({
                id: v.id,
                impact: v.impact,
                nodes: v.nodes.length,
                targets: v.nodes.slice(0, 3).map((n) => n.target),
            }));
            expect(result.violations, `axe ${name}: ${result.violations.map((v) => v.id).join(", ")}`).toEqual([]);
        };

        const capture = async (name: string) => {
            await page.screenshot({ path: path.join(EVIDENCE, `${name}.png`), fullPage: false });
            out.capturas.push(name);
        };

        const medirDesktop = async (state: string, capturar?: string) => {
            const m = await page.evaluate(() => {
                const aside = document.querySelector<HTMLElement>('aside[data-slot="sidebar"]');
                const nav = aside?.querySelector<HTMLElement>('nav[aria-label="Navegação principal"]') ?? null;
                if (!aside || !nav) return null;
                const r = (el: Element) => el.getBoundingClientRect();
                const links = [...nav.querySelectorAll<HTMLElement>("a")];
                const headings = [...nav.querySelectorAll<HTMLElement>("h2")];
                const interativos = [...aside.querySelectorAll<HTMLElement>("a,button")].filter((el) => {
                    const b = r(el);
                    const s = getComputedStyle(el);
                    return b.width > 0 && b.height > 0 && s.visibility !== "hidden" && s.display !== "none";
                });
                const navRect = r(nav);
                return {
                    asideWidth: Math.round(r(aside).width),
                    headerHeight: Math.round(r(aside.querySelector('[data-slot="sidebar-header"]')!).height),
                    footerHeight: Math.round(r(aside.querySelector('[data-slot="sidebar-footer"]')!).height),
                    navClientHeight: nav.clientHeight,
                    navScrollHeight: nav.scrollHeight,
                    navOverflowX: nav.scrollWidth > nav.clientWidth,
                    headings: headings.length,
                    links: links.length,
                    headingsForaDaDobra: headings.filter((h) => r(h).bottom > navRect.bottom + 0.5).length,
                    minLinkHeight: Math.min(...links.map((a) => Math.round(r(a).height))),
                    minLinkWidth: Math.min(...links.map((a) => Math.round(r(a).width))),
                    alvosAbaixoDe24: interativos
                        .filter((el) => {
                            const b = r(el);
                            return b.width < 24 || b.height < 24;
                        })
                        .map((el) => ({
                            tag: el.tagName,
                            label: (el.textContent || el.getAttribute("aria-label") || "").trim().slice(0, 40),
                            w: Math.round(r(el).width),
                            h: Math.round(r(el).height),
                            tabIndex: el.tabIndex,
                        })),
                    bodyScrollWidth: document.body.scrollWidth,
                    innerWidth: window.innerWidth,
                };
            });
            expect(m, `medição ${state}`).not.toBeNull();
            out.estados[state] = m;
            if (capturar) await capture(capturar);
            return m!;
        };

        const medirMobile = async (_state: string) =>
            page.evaluate(() => {
                const dialog = document.querySelector<HTMLElement>('[data-slot="sidebar"][data-mobile="true"]');
                const nav = dialog?.querySelector<HTMLElement>('nav[aria-label="Navegação principal"]') ?? null;
                if (!dialog || !nav) return null;
                const r = (el: Element) => el.getBoundingClientRect();
                const links = [...nav.querySelectorAll<HTMLElement>("a")];
                const headings = [...nav.querySelectorAll<HTMLElement>("h2")];
                const interativos = [...dialog.querySelectorAll<HTMLElement>("a,button")].filter((el) => {
                    const b = r(el);
                    const s = getComputedStyle(el);
                    return b.width > 0 && b.height > 0 && s.visibility !== "hidden" && s.display !== "none";
                });
                return {
                    drawerWidth: Math.round(r(dialog).width),
                    drawerHeight: Math.round(r(dialog).height),
                    headings: headings.length,
                    links: links.length,
                    navClientHeight: nav.clientHeight,
                    navScrollHeight: nav.scrollHeight,
                    minInteractiveWidth: Math.round(Math.min(...interativos.map((el) => r(el).width))),
                    minInteractiveHeight: Math.round(Math.min(...interativos.map((el) => r(el).height))),
                    linksHeight: Math.round(r(links[0]!).height),
                    footerHeight: Math.round(r(dialog.querySelector('[data-slot="sidebar-footer"]')!).height),
                    bodyScrollWidth: document.body.scrollWidth,
                    innerWidth: window.innerWidth,
                };
            });

        // ── Desktop 1440×900 (claro/escuro) ──────────────────────────────────
        await setTheme("light");
        const desktop1440Light = await medirDesktop("1440-light", "sidebar-1440-claro");
        expect(desktop1440Light.asideWidth).toBe(248);
        expect(desktop1440Light.headerHeight).toBe(56);
        // #1385: o rodapé agora leva Configurações + Código-fonte (AGPL) e
        // Sobre e licenças (2 itens compactos) + versão (~133 px com versão).
        expect(desktop1440Light.footerHeight).toBeLessThanOrEqual(140);
        expect(desktop1440Light.headings).toBe(8);
        expect(desktop1440Light.links).toBe(18);
        expect(desktop1440Light.headingsForaDaDobra).toBe(0);
        expect(desktop1440Light.navOverflowX).toBe(false);
        if (desktop1440Light.navScrollHeight > desktop1440Light.navClientHeight + 4) {
            await expect(
                page.getByTestId("sidebar-sinal-rolagem"),
                "#1385: menu rolável em 900px mostra o sinal de rolagem",
            ).toBeVisible();
        } else {
            await expect(page.getByTestId("sidebar-sinal-rolagem")).toHaveCount(0);
        }
        expect(desktop1440Light.alvosAbaixoDe24.filter((x) => x.tabIndex >= 0)).toEqual([]);
        expect(desktop1440Light.bodyScrollWidth).toBeLessThanOrEqual(desktop1440Light.innerWidth + 1);
        await axe("1440-claro");

        await setTheme("dark");
        await medirDesktop("1440-dark", "sidebar-1440-escuro");
        await axe("1440-escuro");

        // Foco visível por teclado em um item inativo do menu (recarrega para
        // o ponto de partida do Tab ser o início do documento).
        await page.goto("/app");
        await expect(sidebar(page)).toBeVisible();
        await setTheme("light");
        let focoNoMenu = false;
        for (let i = 0; i < 40; i += 1) {
            await page.keyboard.press("Tab");
            const ativo = await page.evaluate(() => {
                const el = document.activeElement as HTMLElement | null;
                if (!el || !el.closest('nav[aria-label="Navegação principal"]')) return null;
                const s = getComputedStyle(el);
                return { text: el.textContent?.trim(), outline: `${s.outlineStyle} ${s.outlineWidth}`, offset: s.outlineOffset };
            });
            if (ativo && /Indicadores|Meu Dia/.test(ativo.text ?? "")) {
                out.estados.foco = ativo;
                expect(ativo.outline).toContain("solid 2px");
                expect(ativo.offset).toBe("2px");
                await capture("sidebar-1440-foco-claro");
                focoNoMenu = true;
                break;
            }
        }
        expect(focoNoMenu, "Tab alcançou um item do menu com outline 2px").toBe(true);

        // Foco visível em um item INATIVO do menu expandido (o ativo já foi capturado acima).
        let focoInativo = false;
        for (let i = 0; i < 60; i += 1) {
            await page.keyboard.press("Tab");
            const info = await page.evaluate(() => {
                const el = document.activeElement as HTMLElement | null;
                if (!el || !el.closest('nav[aria-label="Navegação principal"]')) return null;
                if (el.hasAttribute("aria-current")) return null;
                const s = getComputedStyle(el);
                return {
                    text: el.textContent?.trim(),
                    outline: `${s.outlineStyle} ${s.outlineWidth}`,
                    offset: s.outlineOffset,
                };
            });
            if (info && /Pedidos|Clientes|Meu Dia/.test(info.text ?? "")) {
                out.estados.focoInativo = info;
                expect(info.outline).toContain("solid 2px");
                expect(info.offset).toBe("2px");
                await capture("sidebar-1440-foco-inativo-claro");
                focoInativo = true;
                break;
            }
        }
        expect(focoInativo, "Tab alcançou um item inativo do menu com outline 2px").toBe(true);

        // ── 1280×900 ─────────────────────────────────────────────────────────
        await page.setViewportSize({ width: 1280, height: 900 });
        await page.waitForTimeout(100);
        const desktop1280 = await medirDesktop("1280-light", "sidebar-1280-claro");
        expect(desktop1280.asideWidth).toBe(248);
        expect(desktop1280.headingsForaDaDobra).toBe(0);
        if (desktop1280.navScrollHeight > desktop1280.navClientHeight + 4) {
            await expect(
                page.getByTestId("sidebar-sinal-rolagem"),
                "#1385: menu rolável em 900px mostra o sinal de rolagem",
            ).toBeVisible();
        } else {
            await expect(page.getByTestId("sidebar-sinal-rolagem")).toHaveCount(0);
        }
        expect(desktop1280.bodyScrollWidth).toBeLessThanOrEqual(desktop1280.innerWidth + 1);
        await axe("1280-claro");

        // ── Rail (1440×900) ──────────────────────────────────────────────────
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.waitForTimeout(100);
        await triggerDesktop(page, "Recolher menu").click();
        await expect(triggerDesktop(page, "Expandir menu")).toBeVisible();
        await page.waitForTimeout(300);
        const railLight = await medirDesktop("1440-rail-light", "sidebar-1440-rail-claro");
        expect(railLight.asideWidth).toBe(56);
        expect(railLight.headings).toBe(0);
        expect(railLight.links).toBe(18);
        expect(railLight.minLinkHeight).toBe(36);
        expect(railLight.minLinkWidth).toBe(36);
        // #1385: o rodapé do rail ganhou 2 ícones ("Código-fonte (AGPL)" e
        // "Sobre e licenças"); em 900px o rail pode rolar, com alvos ainda
        // ≥24 px. A checagem de rolagem fica DEPOIS do tooltip: rolar o nav
        // dispara o estado assíncrono do sinal de rolagem e, se acontecer
        // antes do focus(), o re-render atrasa/fecha o tooltip do rail.
        expect(railLight.alvosAbaixoDe24.filter((x) => x.tabIndex >= 0)).toEqual([]);

        const expedicao = sidebar(page).getByRole("link", { name: "Expedição", exact: true });
        await expedicao.focus();
        await expect(expedicao).toBeFocused();
        await expect(page.getByRole("tooltip").filter({ hasText: "Expedição" })).toBeVisible();
        await capture("sidebar-1440-rail-tooltip");
        await page.keyboard.press("Escape");
        await axe("rail-claro");
        await capture("sidebar-1440-rail-foco");
        if (railLight.navScrollHeight > railLight.navClientHeight + 1) {
            await page.evaluate(() => {
                const nav = document.querySelector('nav[aria-label="Navegação principal"]')!;
                nav.scrollTop = nav.scrollHeight;
            });
            await expect(
                sidebar(page).getByRole("link", { name: "Comissões", exact: true }),
            ).toBeVisible();
            await page.evaluate(() => {
                const nav = document.querySelector('nav[aria-label="Navegação principal"]')!;
                nav.scrollTop = 0;
            });
            await page.waitForTimeout(100);
        }

        await setTheme("dark");
        const railDark = await medirDesktop("1440-rail-dark", "sidebar-1440-rail-escuro");
        expect(railDark.asideWidth).toBe(56);
        await axe("rail-escuro");
        await setTheme("light");
        await triggerDesktop(page, "Expandir menu").click();
        await expect(triggerDesktop(page, "Recolher menu")).toBeVisible();
        await page.waitForTimeout(300);

        // ── Mobile 390×844 ───────────────────────────────────────────────────
        await page.setViewportSize({ width: 390, height: 844 });
        await page.waitForTimeout(150);
        await expect(page.locator('aside[data-slot="sidebar"]')).toBeHidden();
        await expect(sidebar(page)).toHaveCount(0);
        const gatilho = page.getByRole("button", { name: "Abrir navegação" });
        await expect(gatilho).toBeVisible();
        const fechado390 = await page.evaluate(() => ({
            bodyScrollWidth: document.body.scrollWidth,
            innerWidth: window.innerWidth,
        }));
        out.estados["390-fechado"] = fechado390;
        expect(fechado390.bodyScrollWidth).toBeLessThanOrEqual(fechado390.innerWidth + 1);
        await capture("sidebar-390-fechado-claro");

        await gatilho.click();
        const dialogo = page.getByRole("dialog");
        await expect(dialogo).toBeVisible();
        const mobile390 = await medirMobile("390-light");
        out.estados["390-light"] = mobile390;
        expect(mobile390!.drawerWidth).toBe(320);
        expect(mobile390!.headings).toBe(8);
        expect(mobile390!.links).toBe(18);
        expect(mobile390!.minInteractiveHeight).toBeGreaterThanOrEqual(44);
        expect(mobile390!.minInteractiveWidth).toBeGreaterThanOrEqual(44);
        expect(mobile390!.linksHeight).toBe(44);
        expect(mobile390!.navScrollHeight).toBeGreaterThan(mobile390!.navClientHeight);
        // #1385: Configurações (44) + Código-fonte/Ajuda (2×44) + versão (~20)
        // + gaps/padding ≈ 172 com versão; teto 190 deixa margem sem encolher alvos.
        expect(mobile390!.footerHeight).toBeLessThanOrEqual(190);
        expect(mobile390!.bodyScrollWidth).toBeLessThanOrEqual(mobile390!.innerWidth + 1);
        await capture("sidebar-390-gaveta-claro");
        await axe("390-gaveta-claro");

        await setTheme("dark");
        out.estados["390-dark"] = await medirMobile("390-dark");
        await capture("sidebar-390-gaveta-escuro");
        await axe("390-gaveta-escuro");

        await dialogo.getByRole("button", { name: "Fechar menu" }).click();
        await expect(dialogo).toHaveCount(0);
        await expect(gatilho).toBeFocused();
        // Fecha e captura ainda no tema escuro (a versão anterior trocava para
        // claro antes do print e gerava um PNG claro com nome "escuro").
        await capture("sidebar-390-fechado-escuro");
        await axe("390-fechado-escuro");
        await setTheme("light");

        await setTheme("dark");
        await gatilho.click();
        await expect(dialogo).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(dialogo).toHaveCount(0);
        await expect(gatilho).toBeFocused();
        await setTheme("light");

        await gatilho.click();
        await expect(dialogo).toBeVisible();
        await sidebar(page).getByRole("link", { name: "Funis", exact: true }).click();
        await page.waitForURL(/\/app\/kanban/);
        await expect(dialogo).toHaveCount(0);

        // ── Mobile 320×700 ───────────────────────────────────────────────────
        await page.setViewportSize({ width: 320, height: 700 });
        await page.waitForTimeout(150);
        await gatilho.click();
        await expect(dialogo).toBeVisible();
        const mobile320 = await medirMobile("320-light");
        out.estados["320-light"] = mobile320;
        expect(mobile320!.drawerWidth).toBe(288);
        expect(mobile320!.minInteractiveHeight).toBeGreaterThanOrEqual(44);
        expect(mobile320!.minInteractiveWidth).toBeGreaterThanOrEqual(44);
        expect(mobile320!.bodyScrollWidth).toBeLessThanOrEqual(mobile320!.innerWidth + 1);
        expect(mobile320!.footerHeight).toBeLessThanOrEqual(190);
        await capture("sidebar-320-gaveta-claro");
        await axe("320-gaveta-claro");
        await page.keyboard.press("Escape");
        await expect(dialogo).toHaveCount(0);
        const fechado320 = await page.evaluate(() => ({
            bodyScrollWidth: document.body.scrollWidth,
            innerWidth: window.innerWidth,
        }));
        out.estados["320-fechado"] = fechado320;
        expect(fechado320.bodyScrollWidth).toBeLessThanOrEqual(fechado320.innerWidth + 1);
        await capture("sidebar-320-fechado-claro");

        // ── Breakpoint 1024 / 1023 ───────────────────────────────────────────
        await page.setViewportSize({ width: 1024, height: 900 });
        await page.waitForTimeout(150);
        await expect(sidebar(page)).toBeVisible();
        await expect(gatilho).toBeHidden();
        await page.setViewportSize({ width: 1023, height: 900 });
        await page.waitForTimeout(150);
        await expect(sidebar(page)).toHaveCount(0);
        await expect(gatilho).toBeVisible();

        // ── Persistência do recolhimento (cookie) nos dois sentidos ──────────
        await page.setViewportSize({ width: 1440, height: 900 });
        await context.addCookies([{ name: "sidebar_collapsed", value: "0", domain: "localhost", path: "/" }]);
        await page.goto("/app");
        await expect(sidebar(page)).toBeVisible();
        const cookieValor = async () =>
            (await context.cookies()).find((c) => c.name === "sidebar_collapsed")?.value ?? null;

        await triggerDesktop(page, "Recolher menu").click();
        await expect(triggerDesktop(page, "Expandir menu")).toBeVisible();
        await expect.poll(cookieValor).toBe("1");
        await page.reload();
        await expect(triggerDesktop(page, "Expandir menu")).toBeVisible();
        await page.waitForTimeout(250);
        expect((await medirDesktop("1440-rail-reload"))!.asideWidth).toBe(56);

        await triggerDesktop(page, "Expandir menu").click();
        await expect(triggerDesktop(page, "Recolher menu")).toBeVisible();
        await expect.poll(cookieValor).toBe("0");
        await page.reload();
        await expect(triggerDesktop(page, "Recolher menu")).toBeVisible();
        await page.waitForTimeout(250);
        expect((await medirDesktop("1440-expandido-reload"))!.asideWidth).toBe(248);
        out.estados.cookie = { recolher: "1", expandir: "0", reloadRail: 56, reloadExpandido: 248 };

        // Abrir/fechar a gaveta mobile não altera o cookie do desktop.
        await page.setViewportSize({ width: 390, height: 844 });
        await page.waitForTimeout(150);
        await gatilho.click();
        await expect(dialogo).toBeVisible();
        expect(await cookieValor()).toBe("0");
        await dialogo.getByRole("button", { name: "Fechar menu" }).click();
        await expect(dialogo).toHaveCount(0);
        expect(await cookieValor()).toBe("0");
        out.estados.cookieMobile = await cookieValor();
        await page.setViewportSize({ width: 1440, height: 900 });

        writeFileSync(path.join(EVIDENCE, "medicoes-sidebar-e2e.json"), JSON.stringify(out, null, 2));
    });
});
