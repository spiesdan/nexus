"use client";

import * as React from "react";

/**
 * QUANTO DA TELA ESTÁ FORA DO QUE O NAVEGADOR MOSTRA.
 *
 * `position: fixed; bottom: 0` ancora no layout viewport — no celular isso
 * inclui a faixa da barra de endereço e, com o teclado aberto, a área dele. A
 * barra de ação ficava atrás da chrome no primeiro paint (medido pelo dono em
 * 01/12/2026). `visualViewport` é a única medida do que está de fato visível:
 * `innerHeight - (offsetTop + height)` é a faixa coberta, seja chrome ou
 * teclado. Sem limiar: 60 px de chrome também é 60 px de recuo.
 */
export function recuoDoVisualViewport(
  alturaDaJanela: number,
  vv: { height: number; offsetTop: number },
): number {
  return Math.max(0, Math.round(alturaDaJanela - vv.height - vv.offsetTop));
}

/**
 * O recuo da barra, medido antes do paint quando há DOM (`useLayoutEffect`).
 *
 * No primeiro frame a barra ainda é SSR (sem `bottom`); a medida roda na
 * hidratação, antes da pintura, e a barra nasce já acima da chrome. Depois,
 * `resize`/`scroll` do visualViewport acompanham a chrome recolhendo e o
 * teclado abrindo — sem saltar entre dois estados.
 */
const useEfeitoDeMedida =
  typeof window === "undefined" ? React.useEffect : React.useLayoutEffect;

export function useRecuoDaBarra(): number {
  const [recuo, setRecuo] = React.useState(0);

  useEfeitoDeMedida(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const medir = () => setRecuo(recuoDoVisualViewport(window.innerHeight, vv));
    medir();
    vv.addEventListener("resize", medir);
    vv.addEventListener("scroll", medir);
    return () => {
      vv.removeEventListener("resize", medir);
      vv.removeEventListener("scroll", medir);
    };
  }, []);

  return recuo;
}
