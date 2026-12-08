/**
 * A IMPORTAÇÃO DO MERCOS ESTÁ PARADA? — a regra, pura.
 *
 * O silêncio de 05/12 a 08/12 saiu como "success 0 novos": o worker não tinha
 * como distinguir "nada novo no Mercos" de "o corte travou e há pedidos acima
 * dele". A comparação certa é entre o **maior numero_mercos conhecido** e o
 * **maior número da lista do Mercos** (o topo que o coletor viu).
 *
 * Duas armadilhas medidas pelo Verificador:
 *  1. **reconciliação não é importação.** A run diária das 21:00 também tem
 *     `orders_new = 0` e um summary sem os campos; se contasse, 3 runs de
 *     reconciliação sozinhas alarmariam. Só `tipo='importacao'` entra.
 *  2. **sem staleness o check fica ok para sempre.** Se as coletas pararem
 *     depois de uma run saudável, não há "0 novos" novos para contar. A idade
 *     da run de importação mais recente é o segundo sinal.
 *
 * Regra:
 *  - última importação em `error` → parada imediata ("última importação falhou");
 *  - última importação mais velha que a janela (cron diário) → parada;
 *  - senão: `pendentes > 0` E `LIMIAR_RUNS_SEM_NOVOS` importações concluídas
 *    seguidas com `orders_new = 0`.
 *
 * O caso LEGÍTIMO de 0 novos (lista no topo == conhecido) fica silencioso.
 */
export const LIMIAR_RUNS_SEM_NOVOS = 3;

/**
 * 26 h = cron diário do `mercos-import` (20:00 UTC, logo antes da
 * reconciliação das 21:00) + 2 h de folga para a duração do coletor. Duas
 * janelas de 24 h dariam um dia inteiro de silêncio; 26 h pegam a coleta
 * perdida no primeiro dia.
 */
export const JANELA_MAXIMA_HORAS = 26;

export interface RunDaImportacao {
  tipo?: string | null;
  status: string;
  orders_new: number;
  created_at?: string | null;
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

function ehImportacao(run: RunDaImportacao): boolean {
  return run.tipo !== "reconciliacao";
}

function porCreatedDesc(a: RunDaImportacao, b: RunDaImportacao): number {
  return (b.created_at ?? "").localeCompare(a.created_at ?? "");
}

export function avaliarImportacaoParada(
  runs: readonly RunDaImportacao[],
  opcoes: { agora?: number; limiar?: number; janelaMaximaHoras?: number } = {},
): AvaliacaoDaImportacao {
  const agora = opcoes.agora ?? Date.now();
  const limiar = opcoes.limiar ?? LIMIAR_RUNS_SEM_NOVOS;
  const janela = opcoes.janelaMaximaHoras ?? JANELA_MAXIMA_HORAS;

  // SÓ importação. A reconciliação das 21:00 tem 0 novos e summary vazio;
  // contá-la inventaria sequência e falso positivo.
  const importacoes = runs.filter(ehImportacao).sort(porCreatedDesc);
  const ultima = importacoes[0];

  const maiorConhecido = Math.max(
    0,
    ...importacoes.map((r) => inteiro(r.summary?.maior_numero_mercos) ?? 0),
  );
  const maiorLista = Math.max(0, ...importacoes.map((r) => maiorDaLista(r.summary) ?? 0));

  let runsSemNovos = 0;
  for (const run of importacoes) {
    if (run.status === "error") break; // erro no meio não conta como "sem novos"
    if (run.orders_new > 0) break;
    runsSemNovos += 1;
  }

  const base: AvaliacaoDaImportacao = {
    parada: false,
    motivo: null,
    maiorConhecido,
    maiorLista,
    pendentes: 0,
    runsSemNovos,
  };

  if (!ultima) return base;

  if (ultima.status === "error") {
    return { ...base, parada: true, motivo: "A última importação do Mercos falhou." };
  }

  const criadaEm = Date.parse(ultima.created_at ?? "");
  if (Number.isFinite(criadaEm)) {
    const horas = Math.floor((agora - criadaEm) / 3_600_000);
    if (horas > janela) {
      return {
        ...base,
        parada: true,
        motivo: `A última importação do Mercos foi há ${horas} h (janela ${janela} h).`,
      };
    }
  }

  // `pendentes`: o `a_importar` do coletor é a medida exata; a diferença
  // lista−conhecido é o piso para runs antigas sem o campo.
  const porDiferenca = maiorLista > maiorConhecido ? maiorLista - maiorConhecido : 0;
  const contados = pendentesDoSummary(ultima.summary);
  const pendentes = contados != null ? contados : porDiferenca;

  const parada = pendentes > 0 && runsSemNovos >= limiar;
  return {
    ...base,
    parada,
    pendentes,
    motivo: parada
      ? `${pendentes} pedido(s) acima do corte e ${runsSemNovos} importações sem novos ` +
        `(maior da lista ${maiorLista}, conhecido ${maiorConhecido}).`
      : null,
  };
}
