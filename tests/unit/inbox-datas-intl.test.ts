/**
 * P3 — datas do Inbox em Intl: mesmas saídas em pt-BR do date-fns, e os 6
 * componentes do Inbox deixam de importar date-fns.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  chaveDeDiaLocal,
  distanciaDeTempo,
  ehHoje,
  ehOntem,
  formatarDiaMes,
  formatarDiaMesAno,
  formatarDataHoraCurta,
  formatarHora,
  rotuloDeDia,
} from "@/lib/inbox/datas";

const TAG = "pt-BR";
const AGORA = new Date("2026-12-19T12:00:00");

function menos(segundos: number): Date {
  return new Date(AGORA.getTime() - segundos * 1000);
}

describe("formatação de data em pt-BR (Intl)", () => {
  it("hora, dia/mês, dia/mês/ano e data/hora curta", () => {
    const d = new Date("2026-03-05T14:07:00");
    expect(formatarHora(d, TAG)).toBe("14:07");
    expect(formatarHora(new Date("2026-03-05T00:05:00"), TAG)).toBe("00:05");
    expect(formatarDiaMes(d, TAG)).toBe("05/03");
    expect(formatarDiaMesAno(d, TAG)).toBe("05/03/2026");
    expect(formatarDataHoraCurta(d, TAG)).toBe("05/03/26 14:07");
  });

  it("hoje, ontem e data antiga no rótulo do dia", () => {
    const hoje = new Date("2026-12-19T08:00:00");
    const ontem = new Date("2026-12-18T23:59:00");
    const antiga = new Date("2026-12-10T10:00:00");
    expect(ehHoje(hoje, AGORA)).toBe(true);
    expect(ehOntem(hoje, AGORA)).toBe(false);
    expect(ehHoje(ontem, AGORA)).toBe(false);
    expect(ehOntem(ontem, AGORA)).toBe(true);
    expect(rotuloDeDia(hoje, TAG, (s) => s, AGORA)).toBe("Hoje");
    expect(rotuloDeDia(ontem, TAG, (s) => s, AGORA)).toBe("Ontem");
    expect(rotuloDeDia(antiga, TAG, (s) => s, AGORA)).toBe("10/12/2026");
    expect(chaveDeDiaLocal(new Date("2026-03-05T23:59:00"))).toBe("2026-03-05");
  });
});

describe("distância relativa — mesmas saídas do date-fns pt-BR", () => {
  const casos: Array<[number, string, string]> = [
    [0, "0 segundos", "há 0 segundos"],
    [1, "1 segundo", "há 1 segundo"],
    [5, "5 segundos", "há 5 segundos"],
    [59, "59 segundos", "há 59 segundos"],
    [60, "1 minuto", "há 1 minuto"],
    [90, "2 minutos", "há 2 minutos"],
    [5 * 60, "5 minutos", "há 5 minutos"],
    [3599, "60 minutos", "há 60 minutos"],
    [3600, "1 hora", "há 1 hora"],
    [2 * 3600, "2 horas", "há 2 horas"],
    [24 * 3600, "1 dia", "há 1 dia"],
    [2 * 86400, "2 dias", "há 2 dias"],
    [6 * 86400, "6 dias", "há 6 dias"],
    [7 * 86400, "7 dias", "há 7 dias"],
    [29 * 86400, "29 dias", "há 29 dias"],
    [30 * 86400, "1 mês", "há 1 mês"],
    [60 * 86400, "2 meses", "há 2 meses"],
    [300 * 86400, "10 meses", "há 10 meses"],
    [350 * 86400, "1 ano", "há 1 ano"],
    [600 * 86400, "2 anos", "há 2 anos"],
  ];

  it.each(casos)("%i s antes → sem sufixo e com sufixo", (segundos, semSufixo, comSufixo) => {
    const d = menos(segundos);
    expect(distanciaDeTempo(d, { tag: TAG, agora: AGORA })).toBe(semSufixo);
    expect(
      distanciaDeTempo(d, { tag: TAG, agora: AGORA, addSuffix: true }),
    ).toBe(comSufixo);
  });

  it("futuro usa 'em' com sufixo e o mesmo número sem sufixo", () => {
    const futuro = new Date(AGORA.getTime() + 5 * 60 * 1000);
    expect(distanciaDeTempo(futuro, { tag: TAG, agora: AGORA })).toBe("5 minutos");
    expect(distanciaDeTempo(futuro, { tag: TAG, agora: AGORA, addSuffix: true })).toBe(
      "em 5 minutos",
    );
  });
});

describe("os 6 componentes do Inbox não importam mais date-fns", () => {
  const arquivos = [
    "components/inbox/CRMSidePanel.tsx",
    "components/inbox/ChatThread.tsx",
    "components/inbox/ConversationListItem.tsx",
    "components/inbox/MessageBubble.tsx",
    "components/inbox/NoteCard.tsx",
    "components/inbox/RetentionNotice.tsx",
  ];

  it.each(arquivos)("%s usa Intl via lib/inbox/datas", (arquivo) => {
    const fonte = readFileSync(arquivo, "utf8");
    expect(fonte).not.toMatch(/from ["']date-fns(?:\/locale)?["']/);
    expect(fonte).toMatch(/@\/lib\/inbox\/datas/);
  });
});
