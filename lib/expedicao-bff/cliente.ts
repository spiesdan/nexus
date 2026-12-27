import { respostaMapaSchema, type EstadoEnsaio, type FiltrosDaFila, type RespostaMapa } from "./contratos-fase0";
import { ErroBff, erroDaResposta } from "./erros";
import { cargaRespostaFixture } from "./fixtures-fase0";

/**
 * Cliente tipado único da UI nova para o BFF (`/api/v1/expedicao-bff/**`).
 * - Fase 0: `criarClienteFase0` devolve o adaptador de fixture (não faz fetch).
 * - Fase futura: `criarClienteHttp` usa mesma origem, cookie HttpOnly, `no-store`;
 *   org vem da sessão no servidor e nenhum token é lido/gravado no browser.
 */
export interface ClienteExpedicaoBff {
  listarMapa(filtros?: Partial<FiltrosDaFila>, signal?: AbortSignal): Promise<RespostaMapa>;
}

export function criarClienteFase0(estado: EstadoEnsaio = "dados"): ClienteExpedicaoBff {
  return {
    async listarMapa(filtros = {}, signal) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const resposta = cargaRespostaFixture({ estado, filtros });
      return respostaMapaSchema.parse(resposta);
    },
  };
}

export type OpcoesClienteHttp = {
  fetchImpl?: typeof fetch;
  base?: string;
};

export function criarClienteHttp(opcoes: OpcoesClienteHttp = {}): ClienteExpedicaoBff {
  const fetchImpl = opcoes.fetchImpl ?? fetch;
  const base = opcoes.base ?? "/api/v1/expedicao-bff";
  if (/^https?:\/\//i.test(base)) {
    throw new ErroBff("VALIDATION_ERROR", "O BFF novo só aceita mesma origem.", 400);
  }
  return {
    async listarMapa(filtros = {}, signal) {
      const params = new URLSearchParams();
      if (filtros.busca) params.set("busca", filtros.busca);
      if (filtros.status && filtros.status !== "todos") params.set("status", filtros.status);
      if (filtros.cidade) params.set("cidade", filtros.cidade);
      const url = `${base}/mapa${params.size ? `?${params.toString()}` : ""}`;
      const resposta = await fetchImpl(url, {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
        signal,
        headers: { Accept: "application/json" },
      });
      let corpo: unknown = null;
      try {
        corpo = await resposta.json();
      } catch {
        corpo = null;
      }
      if (!resposta.ok) throw erroDaResposta(resposta.status, corpo);
      const envelope =
        typeof corpo === "object" && corpo !== null && "data" in corpo
          ? (corpo as { data: unknown }).data
          : corpo;
      return respostaMapaSchema.parse(envelope);
    },
  };
}
