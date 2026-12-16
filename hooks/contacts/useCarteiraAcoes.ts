"use client";

import { QueryClientContext } from "@tanstack/react-query";
import { useContext, useMemo } from "react";

import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import type { CarteiraStatus } from "@/lib/contacts/carteira";
import {
  LIMITE_DO_LOTE_CARTEIRA,
  type AcoesDaCarteira,
  type DadosDaProximaAcao,
  type DadosDaTentativa,
  type ResultadoDeAcaoDaCarteira,
} from "@/lib/contacts/carteira-acoes";

function mensagemDeErro(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return "Não foi possível concluir a ação. Tente novamente.";
}

function validarLote(ids: string[]): string | null {
  if (ids.length === 0) return "Selecione ao menos um cliente.";
  if (ids.length > LIMITE_DO_LOTE_CARTEIRA) {
    return `O lote aceita até ${LIMITE_DO_LOTE_CARTEIRA} clientes.`;
  }
  return null;
}

interface RespostaBulkContatos {
  data?: {
    atualizados?: string[];
    ignorados_anonimizados?: string[];
    nao_encontrados?: string[];
  };
}

interface RespostaBulkAtividades {
  data?: {
    criados?: string[];
    ignorados_anonimizados?: string[];
    nao_encontrados?: string[];
    erros?: string[];
  };
}

/**
 * AÇÕES DE ESCRITA DA CARTEIRA (F2b).
 *
 * A confirmação é da tela (diálogo); aqui só mora o HTTP e a invalidação.
 * Depois de qualquer escrita, lista, resumo, ficha e atividades do contato
 * são marcados como velhos — a próxima leitura mostra o que o servidor
 * gravou, não um estado otimista inventado no cliente.
 */
export function useCarteiraAcoes(): AcoesDaCarteira {
  // Contexto opcional: a tela também é renderizada isolada em testes de
  // apresentação, sem QueryClient; sem cache não há o que invalidar.
  const qc = useContext(QueryClientContext);

  return useMemo<AcoesDaCarteira>(() => {
    async function invalidar() {
      if (!qc) return;
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["carteira"] }),
        qc.invalidateQueries({ queryKey: ["carteira-resumo"] }),
        qc.invalidateQueries({ queryKey: ["contacts"] }),
        qc.invalidateQueries({ queryKey: ["contact"] }),
        qc.invalidateQueries({ queryKey: ["contato"] }),
      ]);
    }

    return {
      async alterarStatus(ids: string[], status: CarteiraStatus): Promise<ResultadoDeAcaoDaCarteira> {
        const bloqueio = validarLote(ids);
        if (bloqueio) return { ok: false, erro: bloqueio };
        try {
          const r = await apiClient.post<RespostaBulkContatos>(
            "/api/v1/contacts/carteira/bulk",
            { ids, carteira_status: status },
          );
          await invalidar();
          return {
            ok: true,
            atualizados: r.data?.atualizados?.length ?? 0,
            ignorados: r.data?.ignorados_anonimizados?.length ?? 0,
            naoEncontrados: r.data?.nao_encontrados?.length ?? 0,
          };
        } catch (err) {
          return { ok: false, erro: mensagemDeErro(err) };
        }
      },

      async registrarTentativa(
        ids: string[],
        dados: DadosDaTentativa,
      ): Promise<ResultadoDeAcaoDaCarteira> {
        const bloqueio = validarLote(ids);
        if (bloqueio) return { ok: false, erro: bloqueio };
        const corpo = {
          tipo: dados.tipo,
          resultado: dados.resultado?.trim() || undefined,
          observacao: dados.observacao?.trim() || undefined,
          ocorrida_em: dados.ocorrida_em,
        };
        try {
          if (ids.length === 1) {
            await apiClient.post<{ data?: { id?: string } }>("/api/v1/atividades", {
              contact_id: ids[0],
              ...corpo,
            });
            await invalidar();
            return { ok: true, criados: 1 };
          }
          const r = await apiClient.post<RespostaBulkAtividades>("/api/v1/atividades/bulk", {
            ids,
            ...corpo,
          });
          await invalidar();
          return {
            ok: true,
            criados: r.data?.criados?.length ?? 0,
            ignorados: r.data?.ignorados_anonimizados?.length ?? 0,
            naoEncontrados: r.data?.nao_encontrados?.length ?? 0,
            falhas: r.data?.erros?.length ?? 0,
          };
        } catch (err) {
          return { ok: false, erro: mensagemDeErro(err) };
        }
      },

      async atualizarProximaAcao(
        ids: string[],
        dados: DadosDaProximaAcao,
      ): Promise<ResultadoDeAcaoDaCarteira> {
        const bloqueio = validarLote(ids);
        if (bloqueio) return { ok: false, erro: bloqueio };
        let atualizados = 0;
        let falhas = 0;
        let ultimoErro: string | undefined;
        for (const id of ids) {
          try {
            await apiClient.patch(`/api/v1/contacts/${id}`, {
              proxima_acao_em: dados.em,
              proxima_acao_nota: dados.nota,
            });
            atualizados += 1;
          } catch (err) {
            falhas += 1;
            ultimoErro = mensagemDeErro(err);
          }
        }
        if (atualizados > 0) await invalidar();
        if (falhas > 0) {
          return { ok: false, atualizados, falhas, erro: ultimoErro };
        }
        return { ok: true, atualizados, falhas: 0 };
      },
    };
  }, [qc]);
}
