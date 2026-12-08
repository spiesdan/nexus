/**
 * O ÚLTIMO DOCUMENTO JSON DA SAÍDA DE UM PROCESSO.
 *
 * Medido na rotina diária das 18:00 (04–06/12/2026): o reconciliador imprime
 * `JSON.stringify(resultado, null, 2)`, e o worker lia só a ÚLTIMA linha —
 * que é `}`, não um JSON. O erro era "Unexpected token '}'" e a execução diária
 * morria inteira, sem salvar o resumo.
 *
 * A regra: tenta do fim para o começo o sufixo que começa em `{`. Isso cobre
 * NDJSON (uma linha por evento) e documento indentado. Log depois do JSON não
 * atrapalha: o candidato certo começa no `{` do documento, não na linha de log.
 */
export function ultimoDocumentoJson(texto) {
  const limpo = String(texto ?? "").trim();
  if (!limpo) return {};

  const linhas = limpo.split("\n");
  for (let i = linhas.length - 1; i >= 0; i -= 1) {
    if (!linhas[i].trimStart().startsWith("{")) continue;
    try {
      return JSON.parse(linhas.slice(i).join("\n"));
    } catch {
      // Tenta um `{` mais acima: pode ser log antes do documento.
    }
  }

  throw new Error("Saída do processo sem documento JSON.");
}

/**
 * O status da run de reconciliação a partir do resultado do script.
 *
 * `completa` E `verificado` → `success`; qualquer outra coisa (censo sem meta,
 * parcial, vazio) → `partial`. O erro real (script/saída) não chega aqui: o
 * `executar` rejeita em exit != 0 e o laço marca o run como `error`.
 */
export function statusDaReconciliacao(resultado) {
  return resultado?.status === "completa" && resultado?.verificado === true
    ? "success"
    : "partial";
}
