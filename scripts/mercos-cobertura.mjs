/**
 * COBERTURA DA RECONCILIAÇÃO — a parte que impede "zero ausentes" mentiroso.
 *
 * Uma reconciliação que não olhou todos os números NÃO pode dizer que não
 * falta nada. Aqui a cobertura é resultado, não detalhe de implementação:
 * sem meta do censo, com linha ilegível, com pedido sem detalhe ou com erro
 * nomeado, a rodada é `incompleta` e a frase autorizada é "não verificado: ...".
 */

/** Lista curta de números para a mensagem não virar um dump de 5.858 itens. */
function amostraDeNumeros(numeros, limite = 10) {
  const lista = numeros.filter((n) => Number.isInteger(n));
  const mostra = lista.slice(0, limite).join(", ");
  const resto = lista.length > limite ? ` (+${lista.length - limite})` : "";
  return `${mostra}${resto}`;
}

export function avaliarCobertura({
  censoEsperado = null,
  censoLido = 0,
  linhasIlegiveis = 0,
  registrosSemData = 0,
  /**
   * O censo foi PEDIDO para a janela (o `meta.json` declara `de`/`ate`)?
   *
   * Quando é, a filtragem por data aconteceu na origem e a ausência de data na
   * linha não é falta de cobertura — o cartão da lista do ERP não traz data
   * (medido: 5.930 de 5.930). Sem este flag, uma rodada com cobertura perfeita
   * se declarava incompleta por um motivo que não existe.
   */
  censoDaJanela = false,
  /** Quantos candidatos a comparação aceita; acima disso o censo não foi todo olhado. */
  limiteCenso = null,
  censoAcimaDoLimite = false,
  /** O coletor parou no teto de páginas: a lista pode estar incompleta. */
  censoParouNoLimite = false,
  /** Ausentes sem detalhe: não são perda confirmada, mas também não são cobertura. */
  semDetalhe = 0,
  semDetalheNumeros = [],
  /** Erros de leitura/escrita já nomeados (número + motivo). */
  errosDetalhe = [],
  erros = 0,
} = {}) {
  const motivos = [];
  if (censoEsperado == null) {
    motivos.push("sem meta do censo — não há como saber quantos pedidos a lista tinha");
  } else if (censoLido < censoEsperado) {
    motivos.push(`censo lido ${censoLido} de ${censoEsperado}`);
  }
  if (censoAcimaDoLimite) {
    motivos.push(
      `censo ${censoLido} acima do limite de ${limiteCenso ?? "?"} — nem todos os números foram comparados`,
    );
  }
  if (censoParouNoLimite) {
    motivos.push("censo parou no limite de páginas — a lista pode estar incompleta");
  }
  if (linhasIlegiveis > 0) motivos.push(`${linhasIlegiveis} linha(s) ilegível(is) no censo`);
  if (registrosSemData > 0 && !censoDaJanela) {
    motivos.push(`${registrosSemData} registro(s) sem data de emissão`);
  }
  if (semDetalhe > 0) {
    motivos.push(
      `${semDetalhe} pedido(s) sem detalhe, não confirmados: ${amostraDeNumeros(semDetalheNumeros)}`,
    );
  }
  if (errosDetalhe.length > 0) {
    const amostra = errosDetalhe
      .slice(0, 5)
      .map((e) => `${e.numero ?? "?"}: ${e.motivo}`)
      .join("; ");
    motivos.push(`${errosDetalhe.length} erro(s) de leitura/escrita: ${amostra}`);
    if (erros > errosDetalhe.length) {
      motivos.push(`${erros - errosDetalhe.length} erro(s) de leitura/escrita sem registro`);
    }
  } else if (erros > 0) {
    motivos.push(`${erros} erro(s) de leitura/escrita`);
  }

  return { status: motivos.length > 0 ? "incompleta" : "completa", motivos };
}

/**
 * Regra de ouro: `completa` E `ausentes = 0`. Qualquer outra combinação é
 * "não verificado", com o motivo escrito — nunca um zero sem rosto.
 */
export function avaliarResultado({ cobertura, ausentesDepois = 0, ausentesNumeros = [] }) {
  const { status, motivos } = cobertura;
  const verificado = status === "completa" && ausentesDepois === 0;
  const amostra = ausentesNumeros.filter((n) => Number.isInteger(n)).slice(0, 10).join(", ");
  const onde = amostra ? `: ${amostra}${ausentesNumeros.length > 10 ? " (+)" : ""}` : "";
  const declaracao = verificado
    ? "nenhum pedido de fora"
    : status === "incompleta"
      ? `não verificado: ${motivos.join("; ")}`
      : `não verificado: ${ausentesDepois} ausente(s) após a importação${onde}`;
  return { status, motivos, verificado, declaracao };
}
