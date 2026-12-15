/** Tipos da leitura da lista do Mercos (JS puro, usado por teste e coletor). */
export const SELETOR_PAINEL_PEDIDOS: string;
export const TIMEOUT_PAINEL_MS: number;
export const TIMEOUT_PAINEL_RETENTATIVA_MS: number;
export const ERRO_CONTA_BLOQUEADA: string;
export const AVISO_BLOQUEIO_PAGAMENTO: RegExp;

export interface ErroDeLeituraDoMercos extends Error {
  motivo: string;
}
export function erroDeLeitura(motivo: string): ErroDeLeituraDoMercos;

export interface ErroDeContaBloqueadaDoMercos extends Error {
  codigo: string;
  motivo: string;
}
export function erroDeContaBloqueada(): ErroDeContaBloqueadaDoMercos;
export function ehUrlMeuPlano(url: unknown): boolean;
export function ehBloqueioDePagamento(entrada?: { url?: string; texto?: string }): boolean;

export interface PaginaDaLista {
  goto(url: string, opcoes?: { waitUntil?: string; timeout?: number }): Promise<unknown>;
  waitForSelector(seletor: string, opcoes?: { timeout?: number }): Promise<unknown>;
  url?(): string;
  locator?(seletor: string): { innerText(opcoes?: { timeout?: number }): Promise<string> };
  evaluate?<T>(fn: () => T): Promise<T>;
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
