/**
 * NENHUM PACOTE PODE FECHAR TODAS AS OUTRAS JORNADAS (defeito D3).
 *
 * O defeito D3 da v1.7.0: o dono ligava o primeiro pacote, o teto enchia, e o
 * produto passava a recusar TODOS os outros cards dizendo só "faltam N vagas".
 * A tela oferecia seis jornadas e nenhuma segunda era possível.
 *
 * `pacote-reserva-vaga-da-critica` mede isso a partir do agente que NASCE hoje
 * (o pacote do onboarding). Este arquivo mede a propriedade para TODO pacote,
 * porque o dono pode ter começado por qualquer um: se "Atender" cabe sozinho
 * mas é o único que cabe, quem ligou "Vender" primeiro fica no mesmo beco.
 *
 * A conta é a regra da TELA, não a soma das listas: `vagasExigidasPeloPacote`
 * parte do que já está ligado e soma as automáticas e as críticas do pacote
 * alvo — que é o que o `ToolPicker` recusa ou aceita. Números literais aqui
 * envelheceriam a cada capacidade nova, então todos vêm do catálogo.
 */
import { describe, expect, it } from "vitest";

import { TOOL_CATALOG } from "@/lib/mcp/tools/catalogo";
import { PACOTES, type ToolBundle } from "@/lib/mcp/tools/pacotes";
import {
  TETO_TOOLS_POR_AGENTE,
  ligarPacote,
  vagasExigidasPeloPacote,
} from "@/lib/mcp/tools/selecao-por-pacote";

type Capacidade = { name: string; risco: "seguro" | "atencao" | "critico"; pacotes: ReadonlyArray<ToolBundle> };

const CATALOGO: Capacidade[] = TOOL_CATALOG.map((t) => ({
  name: t.name,
  risco: t.risco,
  pacotes: t.pacotes,
}));

const TODOS = PACOTES.map((p) => p.id);

/** Quanto cada OUTRA jornada exigiria depois deste pacote ligado. */
function segundasJornadas(catalogo: Capacidade[], pacote: ToolBundle) {
  const ligadas = ligarPacote([], catalogo, pacote);
  return TODOS.filter((q) => q !== pacote).map((q) => ({
    pacote: q,
    vagas: vagasExigidasPeloPacote(ligadas, catalogo, q),
  }));
}

describe("todo pacote deixa uma segunda jornada caber no teto", () => {
  it("controle positivo: há pacotes e capacidades para medir", () => {
    expect(TODOS.length).toBeGreaterThan(1);
    expect(CATALOGO.length).toBeGreaterThan(10);
    expect(TETO_TOOLS_POR_AGENTE).toBeGreaterThan(0);
  });

  it.each(TODOS)('depois de "%s", alguma outra jornada ainda cabe', (pacote) => {
    const medidas = segundasJornadas(CATALOGO, pacote);
    const cabem = medidas.filter((m) => m.vagas <= TETO_TOOLS_POR_AGENTE);

    expect(
      cabem.map((m) => m.pacote),
      `ligar "${pacote}" fecha TODAS as outras jornadas no teto de ${TETO_TOOLS_POR_AGENTE}: ` +
        medidas.map((m) => `${m.pacote} exige ${m.vagas}`).join(", ") +
        ". É o beco do defeito D3: a tela oferece a jornada e recusa o clique. " +
        "Ou o pacote encolhe, ou alguma capacidade muda de pacote — não afrouxe a asserção.",
    ).not.toEqual([]);
  });

  it("o instrumento sabe reprovar: um catálogo inflado fecha a segunda jornada", () => {
    // Sem este caso, `segundasJornadas` poderia devolver sempre algo que cabe
    // (por exemplo, somando errado) e os casos acima ficariam verdes sem medir.
    const alvo: ToolBundle = TODOS[0]!;
    const inchado: Capacidade[] = [...CATALOGO];
    for (const q of TODOS) {
      if (q === alvo) continue;
      for (let i = 0; i < TETO_TOOLS_POR_AGENTE; i += 1) {
        inchado.push({ name: `enchimento_${q}_${i}`, risco: "seguro", pacotes: [q] });
      }
    }
    const cabem = segundasJornadas(inchado, alvo).filter((m) => m.vagas <= TETO_TOOLS_POR_AGENTE);
    expect(cabem).toEqual([]);
  });
});
