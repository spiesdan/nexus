export function ultimoDocumentoJson(texto: string): Record<string, unknown>;

export function statusDaReconciliacao(resultado: Record<string, unknown> | null | undefined): "success" | "partial";
