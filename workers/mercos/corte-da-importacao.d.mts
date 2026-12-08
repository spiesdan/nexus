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
