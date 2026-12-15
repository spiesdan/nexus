/** Tipos da normalização do JSONL do coletor para o payload dos RPCs. */

export interface EnderecoClienteDoPedido {
  logradouro?: string | null;
  numero_end?: string | null;
  complemento?: string | null;
  bairro?: string | null;
  cep?: string | null;
  cidade?: string | null;
  uf?: string | null;
  documento?: string | null;
}

export interface ClienteDoPayload {
  razao: string | null;
  fantasia: string | null;
  documento: string | null;
  telefone: string | null;
  cidade: string | null;
  logradouro: string | null;
  numero_end: string | null;
  complemento: string | null;
  bairro: string | null;
  cep: string | null;
  uf: string | null;
}

export interface PedidoNormalizado {
  numero: number;
  status: string;
  status_origem: string;
  cliente_nome: string;
  cliente_documento: string | null;
  mercos_observacoes: string | null;
  vendedor: string | null;
  cliente: ClienteDoPayload;
  endereco_cliente: EnderecoClienteDoPedido | null;
  subtotal_cents: number;
  desconto_cents: number;
  frete_cents: number;
  total_cents: number;
  condicao_pagamento: string | null;
  created_at: string;
  itens: Array<{
    codigo: string | null;
    descricao: string;
    quantidade: number;
    preco_unit_cents: number;
    subtotal_cents: number;
  }>;
}

export type ResultadoNormalizacao =
  | { erro: string; numero: number | null }
  | { pedido: PedidoNormalizado };

export declare function normalizar(linha: string): ResultadoNormalizacao;
