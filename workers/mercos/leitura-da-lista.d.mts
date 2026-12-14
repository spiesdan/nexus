/** Tipos da leitura da lista do Mercos (JS puro, usado por teste e coletor). */
export const SELETOR_PAINEL_PEDIDOS: string;
export const TIMEOUT_PAINEL_MS: number;
export const TIMEOUT_PAINEL_RETENTATIVA_MS: number;

export interface ErroDeLeituraDoMercos extends Error {
  motivo: string;
}
export function erroDeLeitura(motivo: string): ErroDeLeituraDoMercos;

export interface PaginaDaLista {
  goto(url: string, opcoes?: { waitUntil?: string; timeout?: number }): Promise<unknown>;
  waitForSelector(seletor: string, opcoes?: { timeout?: number }): Promise<unknown>;
}

export function abrirPaginaDaLista(
  pagina: PaginaDaLista,
  url: string,
  opcoes?: { timeouts?: number[]; log?: (mensagem: string) => void },
): Promise<{ tentativas: number }>;

export function classificarPaginaDaLista(entrada: { cartoes: number; primeiraColeta: boolean }): {
  vazia: boolean;
  parouPor?: string;
};
