/**
 * DATAS DO INBOX EM `Intl` — sem trazer `date-fns` para o bundle das rotas do
 * Inbox (P3 / G-PERF1). As saídas continuam as mesmas de antes em pt-BR:
 * `HH:mm`, `dd/MM`, `dd/MM/yy HH:mm`, `dd/MM/yyyy`, "Hoje"/"Ontem" e a
 * distância relativa ("há 5 minutos", "2 dias").
 *
 * O idioma vem SEMPRE do chamador (`useTagDeIdioma()`), nunca fixo aqui.
 */

const MS_SEGUNDO = 1000;
const MS_MINUTO = 60_000;
const MINUTOS_DIA = 24 * 60;
const MINUTOS_MES = 30 * MINUTOS_DIA;
const MINUTOS_ANO = 365 * MINUTOS_DIA;

function comoData(valor: Date | string | number): Date {
  return valor instanceof Date ? valor : new Date(valor);
}

function partes(
  d: Date,
  tag: string,
  opcoes: Intl.DateTimeFormatOptions,
): Record<string, string> {
  const saida: Record<string, string> = {};
  for (const p of new Intl.DateTimeFormat(tag, opcoes).formatToParts(d)) {
    if (p.type !== "literal") saida[p.type] = p.value;
  }
  return saida;
}

export function formatarHora(valor: Date | string | number, tag: string): string {
  const p = partes(comoData(valor), tag, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  return `${p.hour}:${p.minute}`;
}

export function formatarDiaMes(valor: Date | string | number, tag: string): string {
  const p = partes(comoData(valor), tag, { day: "2-digit", month: "2-digit" });
  return `${p.day}/${p.month}`;
}

export function formatarDiaMesAno(valor: Date | string | number, tag: string): string {
  const p = partes(comoData(valor), tag, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
  return `${p.day}/${p.month}/${p.year}`;
}

export function formatarDataHoraCurta(valor: Date | string | number, tag: string): string {
  const p = partes(comoData(valor), tag, {
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`;
}

function mesmoDiaLocal(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

export function ehHoje(valor: Date | string | number, agora: Date = new Date()): boolean {
  return mesmoDiaLocal(comoData(valor), agora);
}

export function ehOntem(valor: Date | string | number, agora: Date = new Date()): boolean {
  const ontem = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate() - 1);
  return mesmoDiaLocal(comoData(valor), ontem);
}

/** Chave local `YYYY-MM-DD` para agrupar mensagens por dia (não é data exibida). */
export function chaveDeDiaLocal(d: Date): string {
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

export function rotuloDeDia(
  d: Date,
  tag: string,
  t: (texto: string) => string = (texto) => texto,
  agora: Date = new Date(),
): string {
  if (ehHoje(d, agora)) return t("Hoje");
  if (ehOntem(d, agora)) return t("Ontem");
  return formatarDiaMesAno(d, tag);
}

type UnidadeRelativa = Intl.RelativeTimeFormatUnit;

/**
 * Mesmos limiares e arredondamento do `formatDistanceStrict` do date-fns v4
 * (segundos < 1 min; minutos < 60; horas < 24h; dias < 30d; meses arredondados
 * em 30d, com 12 meses virando "1 ano"; anos em 365d).
 */
export function distanciaDeTempo(
  valor: Date | string | number,
  opcoes: { tag: string; addSuffix?: boolean; agora?: Date | number },
): string {
  const d = comoData(valor);
  const agora = opcoes.agora === undefined ? new Date() : new Date(opcoes.agora);
  const diffMs = d.getTime() - agora.getTime();
  if (!Number.isFinite(diffMs)) return "";
  const minutos = Math.abs(diffMs) / MS_MINUTO;

  let unidade: UnidadeRelativa;
  let quantidade: number;
  if (minutos < 1) {
    unidade = "second";
    quantidade = Math.round(Math.abs(diffMs) / MS_SEGUNDO);
  } else if (minutos < 60) {
    unidade = "minute";
    quantidade = Math.round(minutos);
  } else if (minutos < MINUTOS_DIA) {
    unidade = "hour";
    quantidade = Math.round(minutos / 60);
  } else if (minutos < MINUTOS_MES) {
    unidade = "day";
    quantidade = Math.round(minutos / MINUTOS_DIA);
  } else if (minutos < MINUTOS_ANO) {
    const meses = Math.round(minutos / MINUTOS_MES);
    if (meses === 12) {
      unidade = "year";
      quantidade = 1;
    } else {
      unidade = "month";
      quantidade = meses;
    }
  } else {
    unidade = "year";
    quantidade = Math.round(minutos / MINUTOS_ANO);
  }

  const rtf = new Intl.RelativeTimeFormat(opcoes.tag, { numeric: "always" });
  const assinado = diffMs < 0 ? -quantidade : quantidade;

  if (opcoes.addSuffix) {
    if (quantidade === 0) {
      // Intl usa singular para 0 em pt-BR ("0 segundo"); a saída do date-fns
      // sempre foi plural ("0 segundos"), então a amostra é o plural de 2.
      return rtf
        .formatToParts(-2, unidade)
        .map((p) => (p.type === "integer" ? "0" : p.value))
        .join("");
    }
    return rtf.format(assinado, unidade);
  }

  // Sem sufixo: mantém o número e o plural do Intl, descartando o prefixo
  // ("há "/"em "). Para quantidade zero usa "2" como amostra do plural.
  const partes = rtf.formatToParts(quantidade === 0 ? -2 : assinado, unidade);
  let viuInteiro = false;
  let saida = "";
  for (const p of partes) {
    if (p.type === "integer") {
      viuInteiro = true;
      saida += quantidade === 0 ? "0" : p.value;
    } else if (viuInteiro) {
      saida += p.value;
    }
  }
  return saida.trim();
}
