import { TOOL_CATALOG } from "../../../lib/mcp/tools/catalog";
import type { ToolBundle } from "../../../lib/mcp/tools/pacotes";
import {
  TETO_TOOLS_POR_AGENTE,
  capacidadesAutomaticasDoPacote,
  capacidadesCriticasDoPacote,
  vagasExigidasPeloPacote,
  type CapacidadeSelecionavel,
} from "../../../lib/mcp/tools/selecao-por-pacote";

/**
 * O CENÁRIO DO TETO, DERIVADO DO CATÁLOGO.
 *
 * A spec e o seed do e2e precisam da MESMA lista, e o gate unitário precisa
 * calcular a margem contra o catálogo real. Duplicar a lista faria o gate medir
 * uma cópia que envelhece sozinha — foi o que aconteceu quando o teto subiu e
 * quando o pacote ganhou capacidades: a conta ficou presa em "8 + 24" e a
 * recusa passou a faltar 2 vagas em vez de 1, ou 4 em vez de 1.
 *
 * A regra do cenário: o seed + o pacote "Atender" (com as críticas que o pacote
 * reserva) tem de exceder o teto por EXATAMENTE 1 vaga. Desligar uma capacidade
 * do seed tem de deixar exatamente no teto. Assim o caso continua sendo uma
 * recusa real, não um clique que sempre passa.
 *
 * O TAMANHO DO SEED NÃO É ESCRITO À MÃO. Ele é o que falta para o pacote
 * chegar a `teto + 1`; se o pacote ou o teto mudarem, o seed acompanha. Se o
 * catálogo não tiver capacidades fora do pacote para completar a conta, a
 * montagem falha com mensagem explícita: é problema de produto, não para
 * afrouxar o teste.
 *
 * As capacidades do seed ficam FORA de "Atender": se alguma estivesse dentro,
 * a união seria menor que a soma e a conta não valeria.
 */
export const PACOTE_DO_CENARIO: ToolBundle = "atender";

/**
 * Nomes preferidos para o seed, em ordem. Não é uma contagem: a montagem usa
 * só os primeiros que o catálogo oferecer fora do pacote, quantos forem
 * necessários. Manter os nomes conhecidos primeiro deixa o cenário legível e
 * estável entre execuções.
 */
const PREFERIDAS_DO_SEED = [
  "crm_get_lead",
  "crm_move_lead_stage",
  "crm_list_leads",
  "crm_find_free_slots",
  "crm_list_appointments",
  "crm_book_appointment",
  "crm_reschedule_appointment",
  "crm_list_pipelines",
] as const;

/** A que a spec desliga para liberar a vaga, quando o catálogo a oferecer. */
const PREFERIDA_PARA_DESLIGAR = "crm_list_leads";

export interface CenarioDoTeto {
  teto: number;
  /** Tamanho da união do pacote (automáticas + críticas). */
  pacote: number;
  automaticas: number;
  criticas: number;
  /** Quantas capacidades o seed precisa ter fora do pacote. */
  seed: number;
  uniao: number;
  excedente: number;
  semUma: number;
  /** A capacidade que a spec desliga para liberar a vaga. */
  capacidadeDesligada: string;
  /** A lista que o seed grava e que a spec usa. */
  toolsDoSeed: string[];
}

function uniaoDoPacote(
  catalogo: ReadonlyArray<CapacidadeSelecionavel>,
  pacote: ToolBundle,
): Set<string> {
  return new Set([
    ...capacidadesAutomaticasDoPacote(catalogo, pacote),
    ...capacidadesCriticasDoPacote(catalogo, pacote),
  ]);
}

/**
 * Monta o cenário contra um catálogo. Puro de propósito: o teste unitário o
 * chama com catálogos sintéticos para provar que a falta de margem reprova em
 * vez de virar um cenário silenciosamente inválido.
 */
export function montarCenario(
  catalogo: ReadonlyArray<CapacidadeSelecionavel>,
  pacote: ToolBundle,
  teto: number,
): CenarioDoTeto {
  const doPacote = uniaoDoPacote(catalogo, pacote);
  const automaticas = capacidadesAutomaticasDoPacote(catalogo, pacote);
  const criticas = capacidadesCriticasDoPacote(catalogo, pacote);

  const foraDoPacote = catalogo.map((c) => c.name).filter((n) => !doPacote.has(n));
  const seedNecessario = teto + 1 - doPacote.size;

  if (seedNecessario < 1) {
    throw new Error(
      `O pacote "${pacote}" já ocupa ${doPacote.size} de ${teto} vagas ` +
        `(teto + 1 = ${teto + 1}). O cenário de recusa por 1 vaga não pode ser ` +
        `montado assim: com o próprio pacote já estourando o teto, o clique ` +
        `falharia antes de somar qualquer capacidade do seed. Reveja o pacote ` +
        `ou o teto antes de confiar neste cenário.`,
    );
  }

  if (foraDoPacote.length < seedNecessario) {
    throw new Error(
      `O cenário precisa de ${seedNecessario} capacidade(s) fora do pacote ` +
        `"${pacote}" para a união ficar em ${teto + 1}, mas o catálogo só ` +
        `oferece ${foraDoPacote.length}. Não afrouxe o teste: reequilibre o ` +
        `catálogo ou o pacote.`,
    );
  }

  const preferidas: string[] = PREFERIDAS_DO_SEED.filter((n) => foraDoPacote.includes(n));
  const restantes: string[] = foraDoPacote.filter((n) => !preferidas.includes(n));
  const disponiveis = [...preferidas, ...restantes];
  const toolsDoSeed = disponiveis.slice(0, seedNecessario);

  const capacidadeDesligada = toolsDoSeed.includes(PREFERIDA_PARA_DESLIGAR)
    ? PREFERIDA_PARA_DESLIGAR
    : toolsDoSeed[toolsDoSeed.length - 1]!;

  const uniao = new Set([...toolsDoSeed, ...doPacote]);
  const semUma = new Set([
    ...toolsDoSeed.filter((n) => n !== capacidadeDesligada),
    ...doPacote,
  ]);
  const exigidas = vagasExigidasPeloPacote(toolsDoSeed, catalogo, pacote);

  if (exigidas !== uniao.size) {
    throw new Error(
      `A união calculada (${uniao.size}) diverge das vagas que o produto ` +
        `exige (${exigidas}) para o pacote "${pacote}". A spec mediria uma ` +
        `conta diferente da tela.`,
    );
  }

  return {
    teto,
    pacote: doPacote.size,
    automaticas: automaticas.length,
    criticas: criticas.length,
    seed: toolsDoSeed.length,
    uniao: uniao.size,
    excedente: exigidas - teto,
    semUma: semUma.size,
    capacidadeDesligada,
    toolsDoSeed,
  };
}

/** O cenário real: catálogo deste checkout, pacote e teto do produto. */
export function cenarioDoTeto(): CenarioDoTeto {
  return montarCenario(TOOL_CATALOG, PACOTE_DO_CENARIO, TETO_TOOLS_POR_AGENTE);
}

export const CENARIO = cenarioDoTeto();

/** A lista que o seed grava. Derivada, nunca escrita à mão. */
export const TOOLS_DO_SEED: readonly string[] = CENARIO.toolsDoSeed;
