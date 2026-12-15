/** Tipos do enriquecimento de endereço da ficha do cliente (JS puro). */

export interface EnderecoDaFicha {
  logradouro: string | null;
  numero_end: string | null;
  complemento: string | null;
  bairro: string | null;
  cep: string | null;
  cidade: string | null;
  uf: string | null;
  /** Documento que provou a leitura da ficha (presente no endereço do pedido). */
  documento?: string | null;
}

export interface EntradaDeCache {
  versao: number;
  documento: string;
  lido_em: string;
  endereco: EnderecoDaFicha;
}

export type CacheDeEnderecos = Record<string, EntradaDeCache>;

export interface CandidatoDaBusca {
  href?: string | null;
  texto?: string | null;
}

export declare const DIAS_VALIDADE_CACHE: 30;
export declare const VERSAO_CACHE_ENDERECO: number;

export function lerEnderecoDaFicha(linhas: readonly (string | null | undefined)[]): EnderecoDaFicha;
export function documentosDaFicha(linhas: readonly (string | null | undefined)[]): Set<string>;
export function fichaPertenceAoDocumento(
  linhas: readonly (string | null | undefined)[],
  documento: string | null | undefined,
): boolean;
export function escolherFichaDaBusca(
  candidatos: readonly CandidatoDaBusca[] | null | undefined,
  documento: string | null | undefined,
): string | null;
export function enderecoSemUf(endereco: EnderecoDaFicha | null | undefined): EnderecoDaFicha | null;
export function temEndereco(endereco: EnderecoDaFicha | null | undefined): boolean;
export function faltandoNoEnderecoDeEntrega(
  endereco: Pick<EnderecoDaFicha, "logradouro" | "cidade" | "cep"> | null | undefined,
): string[];
export function chaveCache(documento: string | null | undefined): string | null;
export function entradaCachePertenceAoDocumento(
  entrada: EntradaDeCache | null | undefined,
  documento: string | null | undefined,
): boolean;
export function montarEntradaCache(
  documento: string | null | undefined,
  endereco: EnderecoDaFicha | null | undefined,
  lidoEm?: string,
): EntradaDeCache | null;
export function lerEnderecoDoCache(
  cache: CacheDeEnderecos | null | undefined,
  documento: string | null | undefined,
  agoraMs?: number,
  dias?: number,
): EnderecoDaFicha | null;
export function enderecoDeFichaParaPedido(
  documento: string | null | undefined,
  endereco: EnderecoDaFicha | null | undefined,
): EnderecoDaFicha | null;
export function cacheValido(entrada: { lido_em?: string | null } | null | undefined, agoraMs?: number, dias?: number): boolean;
export function carregarCache(caminho: string, agoraMs?: number, dias?: number): CacheDeEnderecos;
export function salvarCache(caminho: string, cache: CacheDeEnderecos): void;
export function selecionarParaEnriquecer(
  documentos: readonly (string | null | undefined)[],
  cache: CacheDeEnderecos,
  limite?: number,
): string[];
