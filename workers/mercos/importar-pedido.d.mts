export interface ContagemDaImportacao {
  novos: number;
  pulados: number;
  itensNovos: number;
  clientesNovos: number;
  divergentes: number;
}

export interface ErroDaImportacao {
  numero?: number;
  motivo: string;
  detalhe?: string;
}

export type ResultadoDaImportacao =
  | { status: "novo"; numero: number; itens: number; clienteNovo: boolean; semEndereco?: string[] }
  | { status: "pulado"; numero: number }
  | { status: "divergente" | "erro" | "inesperado"; numero: number; motivo: string };

export function enderecoDeEntregaDoPedido(pedido: unknown): {
  logradouro: string | null;
  cidade: string | null;
  cep: string | null;
};

export function importarPedidoNovo(input: {
  admin: { rpc: (nome: string, args: Record<string, unknown>) => Promise<{ data?: unknown; error?: { message: string } | null }> };
  org: string;
  pedido: unknown;
  runId?: string | null;
  log?: (evento: string, dados?: Record<string, unknown>) => void;
}): Promise<ResultadoDaImportacao>;

export function aplicarResultadoDaImportacao(
  resultado: ResultadoDaImportacao,
  contagem: ContagemDaImportacao,
  erros: ErroDaImportacao[],
): void;
