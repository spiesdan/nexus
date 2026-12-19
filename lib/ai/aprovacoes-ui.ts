import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";

/**
 * Contrato de dados da fila de aprovação por passo (B-7 / T4-8).
 *
 * Isolado do componente para que a integração com a rota real seja trocada
 * aqui, sem mexer na tela. O servidor devolve `rotulo`/`explicacao` do
 * catálogo e `resumo` já redigido; a UI nunca recebe nem exibe `args`,
 * `args_hash` ou PII.
 */
export interface AprovacaoPendente {
  id: string;
  tool_name: string;
  rotulo: string;
  explicacao: string;
  status: string;
  requested_at: string;
  expires_at: string;
  agent_id: string | null;
  agent_name: string | null;
  run_id?: string | null;
  job_id?: string | null;
  resumo?: string | null;
}

export interface ResultadoAprovacao {
  id: string;
  status: "executed" | "failed";
  executed_at?: string | null;
  error_message?: string | null;
}

export interface ResultadoRejeicao {
  id: string;
  status: "rejected";
  decided_at?: string | null;
}

export async function listarAprovacoesPendentes(): Promise<AprovacaoPendente[]> {
  const resposta = await apiClient.get<{ data: AprovacaoPendente[] }>(
    "/api/v1/ai/approvals?status=pending",
  );
  return Array.isArray(resposta.data) ? resposta.data : [];
}

export async function aprovarAprovacao(id: string): Promise<ResultadoAprovacao> {
  const resposta = await apiClient.post<{ data: ResultadoAprovacao }>(
    `/api/v1/ai/approvals/${encodeURIComponent(id)}/approve`,
    {},
  );
  return resposta.data;
}

export async function rejeitarAprovacao(id: string): Promise<ResultadoRejeicao> {
  const resposta = await apiClient.post<{ data: ResultadoRejeicao }>(
    `/api/v1/ai/approvals/${encodeURIComponent(id)}/reject`,
    {},
  );
  return resposta.data;
}

export type FalhaDeDecisao = "expirado" | "conflito" | "sem_permissao" | "falha";

/**
 * Traduz o erro da API nas categorias de feedback do parecer de Produto.
 * O 409 `state_conflict` cobre conflito e expiração; a rota distingue os dois
 * pela mensagem ("A aprovação expirou...").
 */
export function classificarFalhaDeDecisao(erro: unknown): FalhaDeDecisao {
  if (erro instanceof ApiError) {
    if (erro.status === 401 || erro.status === 403) return "sem_permissao";
    if (erro.status === 409) {
      return /expir/i.test(erro.message) ? "expirado" : "conflito";
    }
    if (erro.status === 422) return "conflito";
    if (erro.status === 404) return "conflito";
  }
  return "falha";
}
