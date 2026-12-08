/** Tipos da cobertura da reconciliação (JS puro, importado por teste e script). */

export interface Cobertura {
  status: "completa" | "incompleta";
  motivos: string[];
}

export interface ErroNomeado {
  numero?: number | null;
  motivo: string;
}

export function avaliarCobertura(entrada?: {
  censoEsperado?: number | null;
  censoLido?: number;
  linhasIlegiveis?: number;
  registrosSemData?: number;
  censoDaJanela?: boolean;
  limiteCenso?: number | null;
  censoAcimaDoLimite?: boolean;
  censoParouNoLimite?: boolean;
  semDetalhe?: number;
  semDetalheNumeros?: number[];
  errosDetalhe?: ErroNomeado[];
  erros?: number;
}): Cobertura;

export function avaliarResultado(entrada: {
  cobertura: Cobertura;
  ausentesDepois?: number;
  ausentesNumeros?: number[];
}): Cobertura & { verificado: boolean; declaracao: string };
