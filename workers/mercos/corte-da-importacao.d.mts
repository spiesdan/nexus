export function corteDaImportacao(
  admin: unknown,
  org: string,
): Promise<{ maiorNumeroMercos: number; criadoEm: string | null }>;

export function numerosAcimaDoCorte(
  numeros: readonly number[],
  corte: number,
): number[];

export function corteDaColeta(input: {
  maiorNumeroMercos: number;
  revisarDe: number | null;
}): number;

export function resolverAlvosDeRevisao(
  admin: unknown,
  org: string,
  alvos: readonly number[],
): Promise<{
  alvoMercos: Set<number>;
  revisarDe: number | null;
  criadoEm: string | null;
  ignorados: number[];
}>;

export function revisaoCaiuParaColetaNormal(input: {
  alvosVisiveis: readonly number[];
  alvoMercos: Set<number>;
  ignorados: readonly number[];
}): boolean;
