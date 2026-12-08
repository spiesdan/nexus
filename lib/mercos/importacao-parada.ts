/**
 * A IMPORTAÇÃO DO MERCOS ESTÁ PARADA? — a regra, pura.
 *
 * O silêncio de 05/12 a 08/12 saiu como "success 0 novos": o worker não tinha
 * como distinguir "nada novo no Mercos" de "o corte travou e há pedidos acima
 * dele". A comparação certa é entre o **maior numero_mercos conhecido** e o
 * **maior número da lista do Mercos** (o topo que o coletor viu).
 *
 * Regra:
 *  - `pendentes > 0` (lista acima do conhecido) E
 *  - `LIMIAR_RUNS_SEM_NOVOS` runs concluídas seguidas com `orders_new = 0`.
 *
 * O caso LEGÍTIMO de 0 novos (lista no topo == conhecido) fica silencioso,
 * mesmo com muitas runs sem novos: não há pedido acima do corte.
 *
 * N = 3: uma run isolada pode ser 0 novos por coincidência; três seguidas com
 * pedido acima do corte já são o padrão medido em 05/12–08/12. Menos que isso
 * arrisca ruído de fim de semana; mais atrasa o aviso.
 */
export const LIMIAR_RUNS_SEM_NOVOS = 3;

export interface RunDaImportacao {
  status: string;
  orders_new: number;
  summary?: Record<string, unknown> | null;
}

export interface AvaliacaoDaImportacao {
  parada: boolean;
  motivo: string | null;
  maiorConhecido: number;
  maiorLista: number;
  pendentes: number;
  runsSemNovos: number;
}

function inteiro(valor: unknown): number | null {
  return typeof valor === "number" && Number.isInteger(valor) && valor >= 0 ? valor : null;
}

/** O topo da lista: campo explícito ou, para runs antigas, o stdout do coletor. */
function maiorDaLista(summary: Record<string, unknown> | null | undefined): number | null {
  if (!summary) return null;
  const explicito = inteiro(summary.maior_numero_lista);
  if (explicito != null) return explicito;
  const stdout = typeof summary.stdout === "string" ? summary.stdout : "";
  const numeros = [...stdout.matchAll(/maior numero (\d+)/g)].map((m) => Number(m[1]));
  return numeros.length > 0 ? Math.max(...numeros) : null;
}

function pendentesDoSummary(summary: Record<string, unknown> | null | undefined): number | null {
  if (!summary) return null;
  return inteiro(summary.a_importar);
}

export function avaliarImportacaoParada(
  runs: readonly RunDaImportacao[],
  limiar: number = LIMIAR_RUNS_SEM_NOVOS,
): AvaliacaoDaImportacao {
  const concluidas = runs.filter((r) => r.status === "success" || r.status === "partial");
  const maiorConhecido = Math.max(
    0,
    ...concluidas.map((r) => inteiro(r.summary?.maior_numero_mercos) ?? 0),
  );
  const maiorLista = Math.max(0, ...concluidas.map((r) => maiorDaLista(r.summary) ?? 0));

  // `pendentes`: a diferença lista−conhecido; se a run antiga não trouxe o topo
  // da lista, usa o `a_importar` que o coletor contou acima do corte.
  const ultima = concluidas[0];
  const porDiferenca = maiorLista > maiorConhecido ? maiorLista - maiorConhecido : 0;
  // O coletor conta os pedidos acima do corte (`a importar`); é a medida exata.
  // Sem ela, a diferença lista−conhecido é o piso.
  const contados = pendentesDoSummary(ultima?.summary);
  const pendentes = contados != null ? contados : porDiferenca;

  let runsSemNovos = 0;
  for (const run of concluidas) {
    if (run.orders_new > 0) break;
    runsSemNovos += 1;
  }

  const parada = pendentes > 0 && runsSemNovos >= limiar;
  return {
    parada,
    motivo: parada
      ? `${pendentes} pedido(s) acima do corte e ${runsSemNovos} runs sem novos ` +
        `(maior da lista ${maiorLista}, conhecido ${maiorConhecido}).`
      : null,
    maiorConhecido,
    maiorLista,
    pendentes,
    runsSemNovos,
  };
}
