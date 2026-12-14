/**
 * O RESUMO QUE O COLETOR IMPRIME — topo da lista e "a importar".
 *
 * O worker lê essas duas linhas do stdout para alimentar o sinal de importação
 * parada (health). Se a frase do coletor mudar e o parser não acompanhar, os
 * dois viram `null`, o corte cai no piso e o alarme fica mudo — foi o defeito
 * de 05/12. Por isso o parser é puro e testado nas duas formas: com a frase e
 * sem ela (coletor que estourou ou não chegou ao censo).
 */

/**
 * Lê o topo da lista, o "a importar" e devolve `null` quando a linha não
 * existe — sinal de "coletor não chegou lá", não de "zero pedidos".
 *
 * DUAS FRASES DÃO O TOPO, e elas não valem o mesmo:
 * - `topo da lista: N` é o máximo de TODA a lista (coletar.mjs, desde o #1247);
 * - `maior numero N` é o máximo da PÁGINA que parou o censo, então é sempre
 *   <= corte e não serve de topo quando a primeira existe.
 *
 * Por isso a primeira vence e a segunda fica como fallback, para o resumo de
 * uma run antiga (sem a linha do topo) continuar tendo número.
 *
 * @param {string} stdout
 * @returns {{ maiorNumeroLista: number | null, aImportar: number | null }}
 */
export function lerResumoDoColetor(stdout) {
  const texto = typeof stdout === "string" ? stdout : "";
  const topoDaListaBruto = texto.match(/topo da lista: (\d+)/);
  const numerosDaLista = [...texto.matchAll(/maior numero (\d+)/g)].map((m) => Number(m[1]));
  const maiorNumeroLista = topoDaListaBruto
    ? Number(topoDaListaBruto[1])
    : numerosDaLista.length > 0
      ? Math.max(...numerosDaLista)
      : null;
  const aImportarBruto = texto.match(/a importar: (\d+)/);
  const aImportar = aImportarBruto ? Number(aImportarBruto[1]) : null;
  return { maiorNumeroLista, aImportar };
}
