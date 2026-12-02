import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { recuoDoVisualViewport, useRecuoDaBarra } from "./_barra";

/**
 * A BARRA NÃO PODE NASCER ATRÁS DA CHROME.
 *
 * `innerHeight - (visualViewport.height + offsetTop)` é a faixa que o navegador
 * cobre: 60 px de barra de endereço também conta — o limiar de 120 px que
 * existia tratava isso como "não é teclado" e deixava a barra em `bottom: 0`,
 * atrás da chrome no primeiro paint. Estes casos fixam a matemática e o caso
 * "chrome expandida".
 */
describe("recuo da barra pelo visualViewport", () => {
  it("chrome de 60 px também recua a barra — não é só teclado", () => {
    expect(recuoDoVisualViewport(844, { height: 784, offsetTop: 0 })).toBe(60);
  });

  it("teclado aberto soma a área coberta", () => {
    expect(recuoDoVisualViewport(844, { height: 544, offsetTop: 0 })).toBe(300);
  });

  it("página rolada com visualViewport deslocado não gera recuo negativo", () => {
    expect(recuoDoVisualViewport(844, { height: 784, offsetTop: 60 })).toBe(0);
  });
});

describe("useRecuoDaBarra", () => {
  type Ouvinte = () => void;

  function montarVisualViewport(inicial: { height: number; offsetTop: number }) {
    const ouvintes = new Map<string, Set<Ouvinte>>();
    const vv = {
      height: inicial.height,
      offsetTop: inicial.offsetTop,
      addEventListener(tipo: string, fn: Ouvinte) {
        const set = ouvintes.get(tipo) ?? new Set<Ouvinte>();
        set.add(fn);
        ouvintes.set(tipo, set);
      },
      removeEventListener(tipo: string, fn: Ouvinte) {
        ouvintes.get(tipo)?.delete(fn);
      },
      emitir(tipo: string) {
        for (const fn of ouvintes.get(tipo) ?? []) fn();
      },
    };
    Object.defineProperty(window, "visualViewport", { configurable: true, value: vv });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 844 });
    return vv;
  }

  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).visualViewport;
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 768 });
  });

  it("mede a chrome já na hidratação e acompanha teclado/chrome recolhida", () => {
    const vv = montarVisualViewport({ height: 784, offsetTop: 0 });
    const { result } = renderHook(() => useRecuoDaBarra());
    expect(result.current).toBe(60);

    act(() => {
      vv.height = 544; // teclado aberto
      vv.emitir("resize");
    });
    expect(result.current).toBe(300);

    act(() => {
      vv.height = 784; // teclado fechou, chrome recolheu
      vv.offsetTop = 0;
      vv.emitir("resize");
    });
    expect(result.current).toBe(60);

    act(() => {
      vv.height = 844; // chrome recolhida por completo
      vv.emitir("scroll");
    });
    expect(result.current).toBe(0);
  });

  it("sem visualViewport (desktop/jsdom) o recuo é zero", () => {
    const { result } = renderHook(() => useRecuoDaBarra());
    expect(result.current).toBe(0);
  });
});
