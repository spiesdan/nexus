/**
 * CNEFE OFFLINE — o pino de PORTA sem chamar provedor.
 *
 * O CNEFE (Cadastro Nacional de Endereços para Fins Estatísticos, IBGE) é a
 * única fonte que tem o número da casa de forma censitária. Ele não responde
 * por request: o índice é montado por UF numa janela e o backfill casa os
 * destinos contra ele. A chamada online (Nominatim) continua sendo o caminho
 * do pedido; este módulo é a varredura de quem ficou sem pino.
 *
 * A régua é a do dono e não se afrouxa:
 *
 *   - município + número EXATOS; a rua é comparada por similaridade;
 *   - score >= 0,80 grava `geo_fonte = "cnefe"` (é a porta);
 *   - 0,55–0,80 vai para a fila de revisão e NÃO grava;
 *   - empate entre ruas diferentes com o mesmo número vira revisão, nunca
 *     "escolhe a primeira" — homônimo de cidade vizinha não pode virar pino.
 *
 * `S/N`, vazio e `KM` não são porta; sem número não há CNEFE a casar, e o
 * endereço fica para a marcação manual (o aproximado continua sendo do
 * Nominatim).
 */
import { partesDoEnderecoEmLinha } from "@/lib/contacts/endereco-em-linha";
import {
  FONTE_CNEFE,
  FONTE_ENTRADA,
  FONTE_MANUAL,
  FONTE_NUMERO,
  FONTE_POI_GOOGLE,
  fonteEhPontoConfirmado,
} from "./entradas";
import {
  formatarCep,
  limparComplemento,
  normalizarNumero,
  ruaSemNumeroColado,
} from "./geocodificacao";

export { FONTE_CNEFE } from "./entradas";

/** Acima disto o par vira pino; abaixo de `SCORE_REVISAR` nem entra na fila. */
export const SCORE_PORTA = 0.8;
export const SCORE_REVISAR = 0.55;

export interface LinhaCnefe {
  municipio: string;
  logradouro: string;
  numero: number;
  cep?: string | null;
  latitude: number;
  longitude: number;
  /** Quantos endereços do CNEFE caíram neste ponto (peso de desempate). */
  nCasos?: number | null;
  /** Desvio medido do centroide do setor, em metros (informativo). */
  desvioM?: number | null;
}

export interface ConsultaCnefe {
  logradouro?: string | null;
  numero?: string | null;
  cidade?: string | null;
  uf?: string | null;
  cep?: string | null;
}

/**
 * A consulta a partir do DESTINO PERSISTIDO.
 *
 * `shipment_destinations.endereco` é a linha formatada ("Rua X, 123 — Bairro,
 * Cidade/UF, CEP") e as colunas soltas podem ter vindo do CONTATO — o pedido
 * em Mafra/900 com cadastro em Canoinhas/530 guardava 530/Canoinhas. Por isso
 * a linha é a fonte: quando ela tem rua, TUDO sai dela e o contato não
 * participa. As colunas só valem quando a linha não tem rua (destino legado).
 */
export function consultaDeDestino(destino: {
  endereco?: string | null;
  numero?: string | null;
  cidade?: string | null;
  uf?: string | null;
  cep?: string | null;
}): ConsultaCnefe {
  const partes = partesDoEnderecoEmLinha(destino.endereco);
  if (partes.logradouro) {
    // A linha é a fonte dos dados do PEDIDO. As colunas soltas só completam o
    // que a linha não trouxe (snapshot legado / formato antigo) — nunca
    // sobrescrevem cidade/UF/número que a própria linha declara.
    return {
      logradouro: partes.logradouro,
      numero: partes.numero_end ?? destino.numero ?? null,
      cidade: partes.cidade ?? destino.cidade ?? null,
      uf: partes.uf ?? destino.uf ?? null,
      cep: partes.cep ?? destino.cep ?? null,
    };
  }
  return {
    logradouro: null,
    numero: destino.numero ?? null,
    cidade: destino.cidade ?? null,
    uf: destino.uf ?? null,
    cep: destino.cep ?? null,
  };
}

export type DecisaoCnefe = "porta" | "revisar" | "sem_pino";

export type MotivoCnefe =
  | "ok"
  | "score_revisar"
  | "ambiguo"
  | "endereco_incompleto"
  | "numero_nao_porta"
  | "municipio_fora_do_indice"
  | "sem_par_no_cnefe"
  | "pino_travado";

export interface ResultadoCnefe {
  decisao: DecisaoCnefe;
  /** 0–1; é a similaridade da rua já ajustada pelo CEP. */
  score: number;
  motivo: MotivoCnefe;
  candidato?: LinhaCnefe;
  campos_faltando?: string[];
}

const TIPOS: Record<string, string> = {
  R: "RUA",
  RUA: "RUA",
  AV: "AVENIDA",
  AVENIDA: "AVENIDA",
  ROD: "RODOVIA",
  RODOVIA: "RODOVIA",
  AL: "ALAMEDA",
  ALAMEDA: "ALAMEDA",
  TRAV: "TRAVESSA",
  TRAVESSA: "TRAVESSA",
  TV: "TRAVESSA",
  PC: "PRACA",
  PCA: "PRACA",
  PRACA: "PRACA",
  PRAÇA: "PRACA",
  EST: "ESTRADA",
  ESTR: "ESTRADA",
  ESTRADA: "ESTRADA",
  LARGO: "LARGO",
  VIELA: "VIELA",
  BECO: "BECO",
  SERVIDAO: "SERVIDAO",
  PASSARELA: "PASSARELA",
  VIA: "VIA",
};

/**
 * Abreviações que o cadastro usa e o CNEFE escreve por extenso. Expandir é
 * seguro aqui porque a comparação continua exigindo município e número; o que
 * se evita é perder a rua por "PREF." × "PREFEITO".
 */
const ABREVIACOES: Record<string, string> = {
  PREF: "PREFEITO",
  PROFA: "PROFESSORA",
  PROF: "PROFESSOR",
  DR: "DOUTOR",
  DRA: "DOUTORA",
  ENG: "ENGENHEIRO",
  MAL: "MARECHAL",
  GEN: "GENERAL",
  CEL: "CORONEL",
  TEN: "TENENTE",
  CAP: "CAPITAO",
  SGT: "SARGENTO",
  PE: "PADRE",
  STA: "SANTA",
  STO: "SANTO",
  NS: "NOSSA SENHORA",
  DEP: "DEPUTADO",
  SEN: "SENADOR",
  GOV: "GOVERNADOR",
  MIN: "MINISTRO",
};

function semAcento(valor: string): string {
  return valor.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

/** Chave do município: sem acento, caixa alta e sem separadores. */
export function canonizarMunicipio(nome: string | null | undefined): string {
  return semAcento((nome ?? "").trim())
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "");
}

/**
 * A rua comparável: complemento fora, abreviação expandida, sem acento e sem
 * o número colado no fim. `KM` corta o resto — "RODOVIA SC 477 KM 01" é a
 * rodovia, não um logradouro chamado "KM 01".
 */
export function canonizarLogradouro(
  logradouro: string | null | undefined,
  numero?: string | null,
): string {
  // Junta inicial solta ANTES da limpeza: o `limparComplemento` remove letra
  // solta no meio ("CAMPOS S SALES"), e com isso "D AQUINO" viraria "AQUINO".
  const comInicialColada = (logradouro ?? "").replace(
    /(?<![A-Za-z\u00C0-\u024F])([B-DF-HJ-QS-Z])\.?\s+(?=[A-Za-z\u00C0-\u024F]{2,})/g,
    "$1",
  );
  const base = limparComplemento(comInicialColada);
  const semNumero = ruaSemNumeroColado(base, normalizarNumero(numero));
  const cru = semAcento(semNumero)
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim();
  if (!cru) return "";
  const saida: string[] = [];
  for (const token of cru.split(/\s+/)) {
    if (token === "KM" || /^KM\d+$/.test(token)) break;
    const expandido = ABREVIACOES[token] ?? TIPOS[token] ?? token;
    saida.push(...expandido.split(/\s+/));
  }
  // Inicial solta do cadastro ("D AQUINO" × "DAQUINO"): junta na palavra
  // seguinte para a comparação não perder a rua por uma letra separada.
  for (let i = 0; i < saida.length - 1; i++) {
    if (saida[i]!.length === 1 && /^[A-Z]$/.test(saida[i]!)) {
      saida[i + 1] = saida[i]! + saida[i + 1]!;
      saida.splice(i, 1);
      i--;
    }
  }
  // "XV de Novembro" × "15 de Novembro": o mesmo nome em numeração diferente.
  for (let i = 0; i < saida.length; i++) {
    const numero = NUMERAIS[saida[i]!];
    if (numero) saida[i] = numero;
  }
  // Código de rodovia colado no fim de um nome próprio ("Rodovia dos Móveis
  // - SC 418") é o mesmo endereço sem o código no CNEFE. Só remove quando há
  // nome substantivo antes; "Rodovia SC 477" é a própria rodovia e fica.
  const codigo = saida.findIndex(
    (t, i) => CODIGOS_UF.has(t) && /^\d+$/.test(saida[i + 1] ?? ""),
  );
  if (codigo >= 0) {
    const antes = saida.slice(0, codigo).filter((t) => !TOKENS_NEUTROS.has(t));
    if (antes.length > 0) saida.splice(codigo, 2);
  }
  return saida.join(" ").trim();
}

const CODIGOS_UF = new Set([
  "AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS",
  "MG", "PA", "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC",
  "SP", "SE", "TO", "BR",
]);

/** Número de porta do CNEFE: só dígito; `S/N`, vazio e `KM` não são porta. */
export function numeroDePorta(numero: string | null | undefined): number | null {  const bruto = (numero ?? "").trim().toUpperCase();
  if (!bruto || bruto === "SN" || bruto === "S/N" || /^KM\b/.test(bruto)) return null;
  const digitos = normalizarNumero(bruto);
  if (!digitos) return null;
  const n = Number(digitos);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** 1 − Levenshtein/(lenA+lenB): a mesma escala do `fuzz.ratio` do RapidFuzz. */
export function similaridade(a: string, b: string): number {
  if (!a && !b) return 1;
  if (!a || !b) return 0;
  const dist = levenshtein(a, b);
  return 1 - dist / (a.length + b.length);
}

function levenshtein(a: string, b: string): number {
  // Duas linhas bastam: os nomes de rua são curtos e o índice já filtrou por
  // município e número antes de chegar aqui.
  if (a === b) return 0;
  const anterior = new Array<number>(b.length + 1);
  const atual = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) anterior[j] = j;
  for (let i = 1; i <= a.length; i++) {
    atual[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= b.length; j++) {
      const custo = ca === b.charCodeAt(j - 1) ? 0 : 1;
      atual[j] = Math.min(anterior[j]! + 1, atual[j - 1]! + 1, anterior[j - 1]! + custo);
    }
    for (let j = 0; j <= b.length; j++) anterior[j] = atual[j]!;
  }
  return anterior[b.length]!;
}

/**
 * Similaridade da rua: Jaccard dos tokens substantivos (tipo de via e
 * conector não contam) + similaridade de caractere do nome substantivo.
 *
 * O Jaccard é o que impede "Rua São José" de virar "Rua São José Operário" e
 * "Rua São José" de virar "Rua São Jorge". O termo de caractere só dá crédito
 * parcial para erro de digitação — e a equivalência fonética controlada
 * (TOMAS/THOMAZ, TRANCREDO/TANCREDO) entra como token igual.
 */
export function similaridadeDeTokens(a: string, b: string): number {
  const todosA = [...new Set(a.split(" ").filter(Boolean))];
  const todosB = [...new Set(b.split(" ").filter(Boolean))];
  if (todosA.length === 0 || todosB.length === 0) return 0;
  const substA = todosA.filter((t) => !TOKENS_NEUTROS.has(t));
  const substB = todosB.filter((t) => !TOKENS_NEUTROS.has(t));
  const baseA = substA.length > 0 ? substA : todosA;
  const baseB = substB.length > 0 ? substB : todosB;

  const usados = new Set<number>();
  let casados = 0;
  for (const token of baseA) {
    const i = baseB.findIndex((outro, indice) => !usados.has(indice) && mesmoToken(token, outro));
    if (i >= 0) {
      usados.add(i);
      casados++;
    }
  }
  const jaccard = casados / (baseA.length + baseB.length - casados);
  const letras = similaridade(baseA.join(" "), baseB.join(" "));
  return 0.6 * jaccard + 0.4 * letras;
}

/** "THOMAZ" = "TOMAS"; "TRANCREDO" ≈ "TANCREDO" (uma letra); "JORGE" ≠ "JOSE". */
function mesmoToken(a: string, b: string): boolean {
  if (a === b) return true;
  const fa = fonetico(a);
  const fb = fonetico(b);
  if (fa === fb) return true;
  if (a.length < 4 || b.length < 4) return false;
  if (Math.abs(fa.length - fb.length) > 1) return false;
  if (fa[0] !== fb[0]) return false;
  return levenshtein(fa, fb) <= 1;
}

function fonetico(token: string): string {
  return token
    .replace(/PH/g, "F")
    .replace(/H/g, "")
    .replace(/[ZC]/g, "S")
    .replace(/[QK]/g, "K")
    .replace(/[YW]/g, "I")
    .replace(/(.)\1+/g, "$1");
}

/** Tokens que só dizem o tipo/conexão da via, não qual via é. */
const TOKENS_NEUTROS = new Set([
  "RUA",
  "AVENIDA",
  "RODOVIA",
  "ALAMEDA",
  "TRAVESSA",
  "PRACA",
  "ESTRADA",
  "LARGO",
  "VIELA",
  "BECO",
  "SERVIDAO",
  "PASSARELA",
  "VIA",
  "DE",
  "DA",
  "DO",
  "DAS",
  "DOS",
  "E",
  "MARGINAL",
  "ACESSO",
  "CONTORNO",
  "DOUTOR",
  "DOUTORA",
  "PROFESSOR",
  "PROFESSORA",
  "CORONEL",
  "MAJOR",
  "CAPITAO",
  "TENENTE",
  "GENERAL",
  "MARECHAL",
  "PADRE",
  "PREFEITO",
  "PREFEITA",
  "SENADOR",
  "SENADORA",
  "DEPUTADO",
  "DEPUTADA",
  "VEREADOR",
  "VEREADORA",
  "GOVERNADOR",
  "GOVERNADORA",
  "ENGENHEIRO",
  "PIONEIRO",
  "FREI",
  "DOM",
]);

/** Números de rua escritos por extenso ou em algarismo romano. */
const NUMERAIS: Record<string, string> = {
  I: "1", II: "2", III: "3", IV: "4", V: "5", VI: "6", VII: "7", VIII: "8",
  IX: "9", X: "10", XI: "11", XII: "12", XIII: "13", XIV: "14", XV: "15",
  XVI: "16", XVII: "17", XVIII: "18", XIX: "19", XX: "20",
  UM: "1", DOIS: "2", TRES: "3", QUATRO: "4", CINCO: "5", SEIS: "6",
  SETE: "7", OITO: "8", NOVE: "9", DEZ: "10", ONZE: "11", DOZE: "12",
  TREZE: "13", QUATORZE: "14", QUINZE: "15", DEZESSEIS: "16", DEZESSETE: "17",
  DEZOITO: "18", DEZENOVE: "19", VINTE: "20",
};

function distanciaMetros(a: LinhaCnefe, b: LinhaCnefe): number {
  const r = 6371000;
  const rad = Math.PI / 180;
  const dLat = (b.latitude - a.latitude) * rad;
  const dLon = (b.longitude - a.longitude) * rad;
  const lat1 = a.latitude * rad;
  const lat2 = b.latitude * rad;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(h));
}

function cepPrefixo(cep: string | null | undefined): string | null {
  const f = formatarCep(cep);
  return f ? f.replace("-", "").slice(0, 5) : null;
}

/**
 * A decisão de um destino contra os candidatos do CNEFE.
 *
 * Os candidatos podem vir de qualquer município; a função filtra pelo
 * município e pelo número de porta de novo — é barato e impede que um erro de
 * chamada grave pino em cidade vizinha.
 */
export function avaliarCnefe(
  consulta: ConsultaCnefe,
  candidatos: readonly LinhaCnefe[],
): ResultadoCnefe {
  const faltando: string[] = [];
  if (!(consulta.logradouro ?? "").trim()) faltando.push("logradouro");
  if (!(consulta.cidade ?? "").trim()) faltando.push("cidade");
  const numero = numeroDePorta(consulta.numero);
  if (!(consulta.numero ?? "").trim()) faltando.push("numero");
  if (faltando.length > 0) {
    return { decisao: "sem_pino", score: 0, motivo: "endereco_incompleto", campos_faltando: faltando };
  }
  if (numero == null) {
    return { decisao: "sem_pino", score: 0, motivo: "numero_nao_porta" };
  }

  const municipio = canonizarMunicipio(consulta.cidade);
  const rua = canonizarLogradouro(consulta.logradouro, consulta.numero);
  if (!rua) {
    return { decisao: "sem_pino", score: 0, motivo: "endereco_incompleto", campos_faltando: ["logradouro"] };
  }

  const avaliados = candidatos
    .filter((c) => c.numero === numero && canonizarMunicipio(c.municipio) === municipio)
    .map((c) => ({
      candidato: c,
      chave: canonizarLogradouro(c.logradouro),
      score: similaridadeDeTokens(rua, canonizarLogradouro(c.logradouro)),
    }))
    .filter((c) => c.score >= SCORE_REVISAR)
    .sort((a, b) => b.score - a.score || (b.candidato.nCasos ?? 0) - (a.candidato.nCasos ?? 0));

  if (avaliados.length === 0) {
    return { decisao: "sem_pino", score: 0, motivo: "sem_par_no_cnefe" };
  }

  let melhor = avaliados[0]!;
  // O CEP é DESEMPATE, não veto: se o pedido traz CEP e outro candidato da
  // mesma faixa empata tecnicamente, ele vence. CEP divergente com rua
  // exata é erro de cadastro, não motivo para perder a porta.
  const prefixoPedido = cepPrefixo(consulta.cep);
  if (prefixoPedido) {
    const mesmoCep = avaliados.find(
      (c) => cepPrefixo(c.candidato.cep) === prefixoPedido && c.score >= melhor.score - 0.05,
    );
    if (mesmoCep) melhor = mesmoCep;
  }
  // Homônimo: duas ruas diferentes, mesmo número, ambas plausíveis e a
  // centenas de metros uma da outra. Escolher a de maior score seria sorte,
  // não geocodificação — vai para revisão.
  const segundoDistinto = avaliados.find((c) => c.chave !== melhor.chave);
  if (
    segundoDistinto &&
    segundoDistinto.score >= SCORE_PORTA &&
    // Só é empate quando os dois são igualmente plausíveis. Um segundo com
    // 0,85 contra um topo de 1,00 não disputa: é outra rua parecida.
    melhor.score - segundoDistinto.score < 0.03 &&
    distanciaMetros(melhor.candidato, segundoDistinto.candidato) > 100
  ) {
    return {
      decisao: "revisar",
      score: melhor.score,
      motivo: "ambiguo",
      candidato: melhor.candidato,
    };
  }

  const score = melhor.score;
  if (score >= SCORE_PORTA) {
    return { decisao: "porta", score, motivo: "ok", candidato: melhor.candidato };
  }
  if (score >= SCORE_REVISAR) {
    return { decisao: "revisar", score, motivo: "score_revisar", candidato: melhor.candidato };
  }
  return { decisao: "sem_pino", score, motivo: "sem_par_no_cnefe" };
}

const FONTES_QUE_NAO_MELHORAM = new Set<string>([
  FONTE_CNEFE,
  FONTE_NUMERO,
  FONTE_ENTRADA,
  FONTE_MANUAL,
  FONTE_POI_GOOGLE,
]);

/**
 * Fontes que o backfill CNEFE não pode reescrever, além de `entrada_id` e
 * `geo_fonte IS NULL`. `google:poi` é ponto confirmado de mapa: o UPDATE em
 * `scripts/cnefe-destinos.ts` repete esta lista no filtro PostgREST como
 * defesa em profundidade (o `cnefePodeMelhorar` já filtra antes de ler o índice).
 */
export const FONTES_TRAVADAS_CNEFE = [FONTE_MANUAL, FONTE_ENTRADA, FONTE_POI_GOOGLE] as const;

/** Filtro PostgREST do UPDATE do backfill: só grava onde o pino ainda não é decisão humana/Google. */
export function filtroGeoFonteCnefe(): string {
  const valores = FONTES_TRAVADAS_CNEFE.map((f) => `"${f}"`).join(",");
  return `geo_fonte.is.null,geo_fonte.not.in.(${valores})`;
}

/** O pino que varredura nenhuma pode reescrever: entrada marcada, manual ou ponto confirmado do Google. */
export function cnefeTravado(p: { entrada_id?: string | null; geo_fonte?: string | null }): boolean {
  if (p.entrada_id != null) return true;
  const fonte = (p.geo_fonte ?? "").trim();
  return (FONTES_TRAVADAS_CNEFE as readonly string[]).includes(fonte);
}

/** Já é porta (manual/entrada/Nominatim-número/CNEFE/Google POI): não há o que melhorar. */
export function cnefeJaEhPorta(p: { geo_fonte?: string | null }): boolean {
  return fonteEhPontoConfirmado((p.geo_fonte ?? "").trim());
}

/**
 * O CNEFE pode melhorar este pino? Só quando ele ainda não é a porta.
 *
 * Manual e entrada marcada são decisão humana e nunca são reescritos; o
 * Nominatim-número e o próprio CNEFE já são porta. O aproximado (rua, bairro,
 * cidade) e o vazio entram — é exatamente o universo de 100 destinos com
 * número e pino aproximado medido em produção.
 */
/** O patch exato que grava o pino do CNEFE — um lugar só para testar. */
export interface PatchCnefe {
  latitude: number;
  longitude: number;
  geo_status: "ok";
  geo_fonte: string;
  geo_precisao_m: number | null;
  geo_em: string;
}

/**
 * Monta o UPDATE do destino a partir do candidato. `desvioM` é o desvio do
 * centroide do setor (6 m típico; 8,5 m no caso de Santa Cecília) e vai para
 * `geo_precisao_m`; sem desvio medido a coluna fica NULL, nunca inventada.
 */
export function patchCnefe(candidato: LinhaCnefe, agoraIso: string): PatchCnefe {
  return {
    latitude: candidato.latitude,
    longitude: candidato.longitude,
    geo_status: "ok",
    geo_fonte: FONTE_CNEFE,
    geo_precisao_m: candidato.desvioM ?? null,
    geo_em: agoraIso,
  };
}

export function cnefePodeMelhorar(p: {
  geo_fonte?: string | null;
  entrada_id?: string | null;
}): boolean {
  if (p.entrada_id) return false;
  return !FONTES_QUE_NAO_MELHORAM.has((p.geo_fonte ?? "").trim());
}
