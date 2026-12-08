/** Tipos do censo lido do JSONL (JS puro, importado pelo coletor e por teste). */

export interface ItemDoCenso {
  id: string | null;
  numero: number;
  razao_lista: string | null;
  fantasia_lista: string | null;
  data_emissao_lista: string | null;
  status: string | null;
  vendedor_lista: string | null;
}

export function lerListaDoCenso(caminho: string): ItemDoCenso[];
