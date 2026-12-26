/**
 * Expurgo L5 dos arquivos/provas do BFF (P1, C-04/L5, 0400): remove o OBJETO
 * do bucket privado `expedicao-provas` e SÓ ENTÃO o metadado em
 * `expedicao_bff_arquivos`, em lotes, para arquivos com `expira_em <= agora`.
 *
 * Fail-closed em duas direções:
 *  - falha ao remover objeto(s) do storage → NÃO apaga o metadado (o próximo
 *    ciclo tenta de novo e o arquivo continua rastreável);
 *  - falha ao apagar metadado(s) → devolve erro (o objeto já saiu; o próximo
 *    ciclo repete a remoção, que é idempotente, e apaga o metadado).
 * Rodada 2× é idempotente: a segunda não encontra linhas vencidas e devolve 0.
 * Linhas com `expira_em` no futuro nunca entram na seleção.
 */

export interface LinhaArquivoVencido {
  id: string;
  bucket: string;
  storage_path: string;
}

export interface DbExpurgoArquivosExpedicao {
  listarVencidos(
    agoraIso: string,
    limite: number,
  ): Promise<{ data: LinhaArquivoVencido[] | null; error: { message: string } | null }>;
  removerObjetos(
    bucket: string,
    paths: string[],
  ): Promise<{ error: { message: string } | null }>;
  apagarMetadados(ids: string[]): Promise<{ error: { message: string } | null }>;
}

export interface ResultadoExpurgoArquivos {
  removidos: number;
  error: { message: string } | null;
}

/** Expurga um lote de arquivos vencidos; devolve quantos metadados saíram. */
export async function expurgarLoteArquivosExpedicao(
  db: DbExpurgoArquivosExpedicao,
  args: { agoraIso: string; limite: number },
): Promise<ResultadoExpurgoArquivos> {
  if (!args.agoraIso || !Number.isInteger(args.limite) || args.limite <= 0) {
    return { removidos: 0, error: { message: "expurgo_arquivos: prazo/limite invalido" } };
  }
  const { data, error } = await db.listarVencidos(args.agoraIso, args.limite);
  if (error) return { removidos: 0, error };
  const linhas = data ?? [];
  if (linhas.length === 0) return { removidos: 0, error: null };

  const porBucket = new Map<string, string[]>();
  for (const linha of linhas) {
    const paths = porBucket.get(linha.bucket) ?? [];
    paths.push(linha.storage_path);
    porBucket.set(linha.bucket, paths);
  }
  for (const [bucket, paths] of porBucket) {
    const remocao = await db.removerObjetos(bucket, paths);
    if (remocao.error) return { removidos: 0, error: remocao.error };
  }

  const ids = linhas.map((l) => l.id);
  const apagado = await db.apagarMetadados(ids);
  if (apagado.error) return { removidos: 0, error: apagado.error };
  return { removidos: ids.length, error: null };
}
