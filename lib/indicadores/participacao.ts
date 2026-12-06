/**
 * PARTICIPAÇÃO POR MAIOR RESTO — a soma tem de dar exatamente 100,0%.
 *
 * Arredondar cada cidade isoladamente (`toFixed(1)`) faz 33,3 + 33,3 + 33,3
 * virar 99,9: o rodapé desmente a tabela. O método do maior resto distribui
 * os décimos que faltam entre as maiores frações, com empate resolvido pela
 * ordem de entrada (estável).
 *
 * `null` quando o total do período é zero — não existe participação em nada.
 */
export function participacaoPorMaiorResto(valores: number[]): (number | null)[] {
  const total = valores.reduce((soma, v) => soma + Math.max(0, v), 0);
  if (total <= 0) return valores.map(() => null);

  const exatos = valores.map((v) => (Math.max(0, v) * 1000) / total);
  const piso = exatos.map((v) => Math.floor(v));
  let faltam = 1000 - piso.reduce((soma, v) => soma + v, 0);
  const ordem = exatos
    .map((v, i) => ({ i, resto: v - Math.floor(v) }))
    .sort((a, b) => b.resto - a.resto || a.i - b.i);
  const decimos = [...piso];
  for (let k = 0; faltam > 0; k += 1, faltam -= 1) {
    const alvo = ordem[k % ordem.length]!;
    decimos[alvo.i] = (decimos[alvo.i] ?? 0) + 1;
  }
  return decimos.map((d) => d / 10);
}

/** "33,3%" — o padrão brasileiro, sem depender do locale do runtime. */
export function formatarParticipacao(pct: number | null): string {
  if (pct == null) return "—";
  return `${pct.toFixed(1).replace(".", ",")}%`;
}
