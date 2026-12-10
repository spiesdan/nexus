import { TOOL_CATALOG } from "../../../lib/mcp/tools/catalog";
import type { ToolBundle } from "../../../lib/mcp/tools/pacotes";
import {
  TETO_TOOLS_POR_AGENTE,
  capacidadesAutomaticasDoPacote,
  capacidadesCriticasDoPacote,
  vagasExigidasPeloPacote,
} from "../../../lib/mcp/tools/selecao-por-pacote";

/**
 * O CENÁRIO DO TETO, numa fonte só.
 *
 * A spec e o seed do e2e precisam da MESMA lista, e o gate unitário precisa
 * calcular a margem contra o catálogo real. Duplicar a lista faria o gate
 * medir uma cópia que envelhece sozinha.
 *
 * A regra do cenário: o seed + o pacote "Atender" (com as críticas que o pacote
 * reserva) tem de exceder o teto por EXATAMENTE 1 vaga. Desligar uma capacidade
 * do seed tem de deixar exatamente no teto. Assim o caso continua sendo uma
 * recusa real, não um clique que sempre passa.
 *
 * As capacidades do seed ficam FORA de "Atender": se alguma estivesse dentro,
 * a união seria menor que a soma e a conta não valeria.
 */
export const PACOTE_DO_CENARIO: ToolBundle = "atender";

export const TOOLS_DO_SEED = [
  // As três originais primeiro: o caso do teto desliga `TOOLS_DO_SEED[2]` para
  // liberar exatamente uma vaga, e a ordem é o que mantém esse índice válido.
  "crm_get_lead",
  "crm_move_lead_stage",
  "crm_list_leads",
  // As quatro abaixo são da família de agenda e ficam fora de "Atender".
  "crm_find_free_slots",
  "crm_list_appointments",
  "crm_book_appointment",
  "crm_list_pipelines",
  // `crm_list_event_types` saiu quando o teto foi para 31 e o pacote Atender
  // chegou a 24: 9 do seed + 24 = 33 (faltavam 2). Com 8, a união era 32
  // (falta 1) e desligar uma deixava 31, o teto exato.
  //
  // `crm_reschedule_appointment` saiu em 2026-12-10, quando as leituras
  // fiscais entraram em "Atender" e o pacote foi a 25: 8 do seed + 25 = 33
  // (faltavam 2). Com 7, a união volta a 32 e desligar uma deixa 31.
] as const;

export interface CenarioDoTeto {
  teto: number;
  seed: number;
  automaticas: number;
  criticas: number;
  uniao: number;
  excedente: number;
  semUma: number;
  /** A capacidade que a spec desliga para liberar a vaga. */
  capacidadeDesligada: string;
}

export function cenarioDoTeto(): CenarioDoTeto {
  const automaticas = capacidadesAutomaticasDoPacote(TOOL_CATALOG, PACOTE_DO_CENARIO);
  const criticas = capacidadesCriticasDoPacote(TOOL_CATALOG, PACOTE_DO_CENARIO);
  const uniao = new Set([...TOOLS_DO_SEED, ...automaticas, ...criticas]);
  const capacidadeDesligada = TOOLS_DO_SEED[2]!;
  const semUma = new Set([
    ...TOOLS_DO_SEED.filter((n) => n !== capacidadeDesligada),
    ...automaticas,
    ...criticas,
  ]);
  const exigidas = vagasExigidasPeloPacote(TOOLS_DO_SEED, TOOL_CATALOG, PACOTE_DO_CENARIO);
  return {
    teto: TETO_TOOLS_POR_AGENTE,
    seed: TOOLS_DO_SEED.length,
    automaticas: automaticas.length,
    criticas: criticas.length,
    uniao: uniao.size,
    excedente: exigidas - TETO_TOOLS_POR_AGENTE,
    semUma: semUma.size,
    capacidadeDesligada,
  };
}
