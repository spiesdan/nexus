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
 *  - última importação concluída em `error` → parada imediata
 *    ("última importação falhou"); `queued`/`running` na frente não escondem
 *    um erro concluído;
 *  - importação mais recente (QUALQUER status) mais velha que a janela
 *    (cron diário) → parada;
 *  - senão: `pendentes > 0` E `LIMIAR_RUNS_SEM_NOVOS` importações concluídas
 *    seguidas com `orders_new = 0`.
 *
 * O caso LEGÍTIMO de 0 novos (lista no topo == conhecido) fica silencioso.
 *
 * `queued`/`running` são o próprio cron/worker em andamento: não entram na
 * sequência de "sem novos" (senão o health pisca `degraded` durante a run e
 * uma `queued` na frente esconderia a última concluída em `error`).
 */
export const LIMIAR_RUNS_SEM_NOVOS = 3;

/**
 * Quantas runs o health lê. A sequência precisa de 3 concluídas, mas
 * `queued`/`running` podem estar à frente — e a última concluída em `error`
 * não pode cair fora da janela.
 */
export const RUNS_LIDAS_NO_HEALTH = 12;

/**
 * 26 h = cron diário do `mercos-import` (20:00 UTC, logo antes da
 * reconciliação das 21:00) + 2 h de folga para a duração do coletor. Duas
 * janelas de 24 h dariam um dia inteiro de silêncio; 26 h pegam a coleta
 * perdida no primeiro dia.
 */
export const JANELA_MAXIMA_HORAS = 26;

/** Concluídas: estados em que a run já produziu resultado. */
const CONCLUIDAS = new Set(["success", "partial", "error"]);

export interface RunDaImportacao {
  tipo?: string | null;
  status: string;
  orders_new: number;
  created_at?: string | null;
  summary?: Record<string, unknown> | null;
  errors?: unknown;
}

export interface AvaliacaoDaImportacao {
  parada: boolean;
  motivo: string | null;
  maiorConhecido: number;
  maiorLista: number;
  pendentes: number;
  runsSemNovos: number;
  contaBloqueada: boolean;
}

const MOTIVO_CONTA_BLOQUEADA = "mercos_conta_bloqueada";

function bloqueioDePagamentoNoErro(run: RunDaImportacao | undefined): boolean {
  if (!run?.errors) return false;
  try {
    return JSON.stringify(run.errors).includes(MOTIVO_CONTA_BLOQUEADA);
  } catch {
    return false;
  }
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
  // Staleness olha a atividade mais recente de QUALQUER status: uma run
  // `queued`/`running` recém-criada é o cron vivo, não silêncio.
  const maisRecente = importacoes[0];
  // Erro é da última run CONCLUÍDA: uma `queued`/`running` na frente do worker
  // não pode esconder a importação que falhou.
  const ultimaConcluida = importacoes.find((r) => CONCLUIDAS.has(r.status));

  // Sem nenhuma importação na janela, não há amostra: não alarma.
  if (!maisRecente) {
    return {
      parada: false,
      motivo: null,
      maiorConhecido: 0,
      maiorLista: 0,
      pendentes: 0,
      runsSemNovos: 0,
      contaBloqueada: false,
    };
  }

  // A referência é a última run CONCLUÍDA: é ela que diz onde o coletor parou.
  // Usar o máximo de toda a janela misturava estados e, com o topo medido,
  // mantinha um alarme já resolvido pela run seguinte.
  const referencia = ultimaConcluida ?? maisRecente;
  const maiorConhecido = Math.max(0, inteiro(referencia.summary?.maior_numero_mercos) ?? 0);
  const maiorLista = Math.max(0, maiorDaLista(referencia.summary) ?? 0);

  let runsSemNovos = 0;
  for (const run of importacoes) {
    if (!CONCLUIDAS.has(run.status)) continue; // queued/running não contam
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
    contaBloqueada: false,
  };

  if (ultimaConcluida?.status === "error") {
    const contaBloqueada = bloqueioDePagamentoNoErro(ultimaConcluida);
    return {
      ...base,
      parada: true,
      contaBloqueada,
      motivo: contaBloqueada
        ? "A conta do Mercos está bloqueada temporariamente por pagamento não identificado; " +
          "regularize os boletos em aberto no Mercos para retomar a importação."
        : "A última importação do Mercos falhou.",
    };
  }

  const criadaEm = Date.parse(maisRecente.created_at ?? "");
  if (Number.isFinite(criadaEm)) {
    // `>=`: o limite declarado (26 h) é o limite efetivo. `>` só alarmava aos
    // 27 h e deixava 25h59m calado com o texto dizendo 26.
    const horas = Math.floor((agora - criadaEm) / 3_600_000);
    if (horas >= janela) {
      return {
        ...base,
        parada: true,
        motivo: `A última importação do Mercos foi há ${horas} h (janela ${janela} h).`,
      };
    }
  }

  // `pendentes`: com topo de lista medido, a diferença lista−conhecido é a
  // medida certa do que está ACIMA do corte. O `a_importar` do coletor conta o
  // que ele vai LER (inclui pedido já conhecido reaberto na janela), então
  // usá-lo como pendente alarmava "12 acima do corte" com topo 19953 e
  // conhecido 19973. Ele só serve de piso quando o resumo é antigo e não tem
  // topo nenhum.
  const porDiferenca = maiorLista > maiorConhecido ? maiorLista - maiorConhecido : 0;
  const contados = pendentesDoSummary(ultimaConcluida?.summary ?? maisRecente.summary);
  const pendentes = maiorLista > 0 ? porDiferenca : (contados ?? 0);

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
