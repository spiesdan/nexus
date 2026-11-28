export interface ImagemPublicavel {
  name: string;
  dockerfile: string;
  context: string;
  grupo: string;
  title: string;
  sempre?: true;
  caminhos?: readonly string[];
}

export interface Selecao {
  matriz: ImagemPublicavel[];
  esperado: string[];
}

export declare const IMAGENS: readonly ImagemPublicavel[];
export declare const MUDANCA_DO_FILTRO: readonly string[];
export declare function sob(p: string, prefixo: string): boolean;
export declare function filtrar(mudou: readonly string[]): Selecao;
export declare function todas(): Selecao;
