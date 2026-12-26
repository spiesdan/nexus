// Critério numérico do 404 uniforme (catálogo G2 v1.1, §1.2 da revisão Segurança):
// - status e cabeçalhos (mascarando Date/X-Request-Id) e corpo com mesmo template/tamanho;
// - 5 warmups + >=50 pares intercalados;
// - |mediana_B - mediana_inexistente| <= 25 ms;
// - IC 95% bootstrap da diferença de medianas dentro de [-50, +50] ms;
// - Mann-Whitney só reprova quando p < 0,01 E |Cliff delta| >= 0,2.
// Sem dependências externas.

export const LIMITES_UNIFORMIDADE = Object.freeze({
  pares: 50,
  warmups: 5,
  diferencaMedianaMaxMs: 25,
  icMinMs: -50,
  icMaxMs: 50,
  pMin: 0.01,
  cliffMin: 0.2,
  iteracoesBootstrap: 2000,
  seedBootstrap: 0x6732,
});

export function mediana(valores) {
  if (!Array.isArray(valores) || valores.length === 0) return Number.NaN;
  const ordenados = [...valores].sort((a, b) => a - b);
  const meio = ordenados.length >> 1;
  return ordenados.length % 2 === 1 ? ordenados[meio] : (ordenados[meio - 1] + ordenados[meio]) / 2;
}

function gerador(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function bootstrapICDifMediana(a, b, opcoes = {}) {
  const iteracoes = opcoes.iteracoes ?? LIMITES_UNIFORMIDADE.iteracoesBootstrap;
  const seed = opcoes.seed ?? LIMITES_UNIFORMIDADE.seedBootstrap;
  const n1 = a.length;
  const n2 = b.length;
  if (n1 === 0 || n2 === 0) return [Number.NaN, Number.NaN];
  const rng = gerador(seed);
  const difs = [];
  for (let i = 0; i < iteracoes; i += 1) {
    const ra = new Array(n1);
    const rb = new Array(n2);
    for (let j = 0; j < n1; j += 1) ra[j] = a[Math.floor(rng() * n1)];
    for (let j = 0; j < n2; j += 1) rb[j] = b[Math.floor(rng() * n2)];
    difs.push(mediana(ra) - mediana(rb));
  }
  difs.sort((x, y) => x - y);
  const pos = (q) => Math.min(difs.length - 1, Math.max(0, Math.floor(q * (difs.length - 1))));
  return [difs[pos(0.025)], difs[pos(0.975)]];
}

function erf(x) {
  const sinal = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-ax * ax);
  return sinal * y;
}

function normalCdf(x) {
  return 0.5 * (1 + erf(x / Math.SQRT2));
}

/** Mann-Whitney U bilateral (aproximação normal com correção de empates e continuidade) + Cliff delta. */
export function mannWhitneyCliff(a, b) {
  const n1 = a.length;
  const n2 = b.length;
  if (n1 === 0 || n2 === 0) return { u: Number.NaN, p: 1, cliff: 0 };
  const combinado = [
    ...a.map((v) => ({ v, g: 0 })),
    ...b.map((v) => ({ v, g: 1 })),
  ].sort((x, y) => x.v - y.v);
  const n = n1 + n2;
  const ranks = new Array(n);
  const empates = [];
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && combinado[j + 1].v === combinado[i].v) j += 1;
    const rankMedio = (i + j + 2) / 2; // ranks 1-based: (i+1 + j+1)/2
    for (let k = i; k <= j; k += 1) ranks[k] = rankMedio;
    if (j > i) empates.push(j - i + 1);
    i = j + 1;
  }
  let r1 = 0;
  for (let k = 0; k < n; k += 1) if (combinado[k].g === 0) r1 += ranks[k];
  const u1 = r1 - (n1 * (n1 + 1)) / 2;
  const mu = (n1 * n2) / 2;
  let correcaoEmpates = 0;
  for (const t of empates) correcaoEmpates += t * t * t - t;
  const variancia = ((n1 * n2) / 12) * (n + 1 - correcaoEmpates / (n * (n - 1)));
  let p = 1;
  if (variancia > 0) {
    let z = u1 - mu;
    if (z > 0) z -= 0.5;
    else if (z < 0) z += 0.5;
    p = Math.min(1, Math.max(0, 2 * (1 - normalCdf(Math.abs(z / Math.sqrt(variancia))))));
  }
  const cliff = (2 * u1) / (n1 * n2) - 1;
  return { u: u1, p, cliff };
}

export function avaliarTempos(amostrasB, amostrasInexistente, limites = {}) {
  const cfg = { ...LIMITES_UNIFORMIDADE, ...limites };
  const motivos = [];
  if (!Array.isArray(amostrasB) || !Array.isArray(amostrasInexistente) || amostrasB.length < 2 || amostrasInexistente.length < 2) {
    return { ok: false, motivos: ["amostras_insuficientes"], medianaB: Number.NaN, medianaInexistente: Number.NaN, diferencaMediana: Number.NaN, ic95: [Number.NaN, Number.NaN], p: 1, cliff: 0, n: [amostrasB?.length ?? 0, amostrasInexistente?.length ?? 0] };
  }
  const medianaB = mediana(amostrasB);
  const medianaInexistente = mediana(amostrasInexistente);
  const diferencaMediana = medianaB - medianaInexistente;
  const ic95 = bootstrapICDifMediana(amostrasB, amostrasInexistente, cfg);
  const { p, cliff } = mannWhitneyCliff(amostrasB, amostrasInexistente);
  if (!(Math.abs(diferencaMediana) <= cfg.diferencaMedianaMaxMs)) motivos.push("diferenca_de_mediana_acima_do_limite");
  if (!(ic95[0] >= cfg.icMinMs && ic95[1] <= cfg.icMaxMs)) motivos.push("ic95_fora_da_faixa");
  if (p < cfg.pMin && Math.abs(cliff) >= cfg.cliffMin) motivos.push("mann_whitney_significativo_com_cliff_relevante");
  return { ok: motivos.length === 0, motivos, medianaB, medianaInexistente, diferencaMediana, ic95, p, cliff, n: [amostrasB.length, amostrasInexistente.length] };
}
