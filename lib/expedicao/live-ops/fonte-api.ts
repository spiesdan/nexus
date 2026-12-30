/**
 * FONTE REAL DA PRÉVIA F1 — consome os endpoints do #1371 já na main:
 *
 *   GET /api/v1/shipments/mapa?...
 *   GET /api/v1/shipments/[id]/timeline?ordem=asc|desc
 *
 * Somente leitura: GET, `credentials: "same-origin"` (cookie de sessão/RLS),
 * `cache: "no-store"`, sem service role e sem qualquer método mutante. O
 * envelope `{ data, meta }` de `lib/api/wrappers.ts` é achatado para o mesmo
 * tipo `RespostaDoMapa`/`RespostaTimeline` que a UI já usa — trocar de fonte
 * não muda nenhum componente. Falhas 5xx viram uma cópia amigável (nunca a
 * mensagem crua do servidor); 4xx acionáveis preservam a mensagem do envelope
 * (ex.: filtro inválido). O estado de erro oferece "Tentar novamente".
 */
import type {
  MetaDoMapa,
  ParametrosDoMapa,
  RespostaDoMapa,
  RespostaTimeline,
} from "./contrato";
import type { FonteLiveOps } from "./fonte";

const ENDPOINT_MAPA = "/api/v1/shipments/mapa";

function montarQuery(parametros: ParametrosDoMapa): string {
  const qs = new URLSearchParams();
  const adicionar = (chave: string, valor: string | number | undefined) => {
    if (valor === undefined || valor === null) return;
    const texto = String(valor).trim();
    if (!texto) return;
    qs.set(chave, texto);
  };
  adicionar("status", parametros.status);
  adicionar("busca", parametros.busca);
  adicionar("cidade", parametros.cidade);
  adicionar("equipe", parametros.equipe);
  adicionar("de", parametros.de);
  adicionar("ate", parametros.ate);
  adicionar("pagina", parametros.pagina);
  adicionar("limite", parametros.limite);
  const texto = qs.toString();
  return texto ? `?${texto}` : "";
}

async function lerEnvelope<T>(resposta: Response, contexto: string): Promise<{ data: T; meta: unknown }> {
  let corpo: unknown = null;
  try {
    corpo = await resposta.json();
  } catch {
    corpo = null;
  }
  const objeto =
    corpo && typeof corpo === "object" && !Array.isArray(corpo)
      ? (corpo as Record<string, unknown>)
      : null;
  if (!resposta.ok) {
    if (resposta.status >= 500) {
      throw new Error("Não foi possível carregar as cargas agora. Tente novamente em instantes.");
    }
    const erro =
      objeto && objeto.error && typeof objeto.error === "object"
        ? (objeto.error as Record<string, unknown>)
        : null;
    const mensagem =
      erro && typeof erro.message === "string" && erro.message.trim()
        ? erro.message.trim()
        : `${contexto}: HTTP ${resposta.status}`;
    throw new Error(mensagem);
  }
  if (!objeto || !("data" in objeto)) {
    throw new Error(`${contexto}: resposta fora do contrato da API.`);
  }
  return { data: objeto.data as T, meta: objeto.meta };
}

function metaDoMapa(meta: unknown, padrao: { pagina: number; limite: number; total: number; quantidade: number }): MetaDoMapa {
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) {
    return {
      total: padrao.total,
      pagina: padrao.pagina,
      limite: padrao.limite,
      tem_mais: padrao.pagina * padrao.limite < padrao.total,
      truncada: padrao.total > padrao.quantidade,
    };
  }
  const m = meta as Record<string, unknown>;
  return {
    total: typeof m.total === "number" ? m.total : padrao.total,
    pagina: typeof m.pagina === "number" ? m.pagina : padrao.pagina,
    limite: typeof m.limite === "number" ? m.limite : padrao.limite,
    tem_mais: typeof m.tem_mais === "boolean" ? m.tem_mais : false,
    truncada: typeof m.truncada === "boolean" ? m.truncada : padrao.total > padrao.quantidade,
  };
}

export function criarFonteApi(): FonteLiveOps {
  return {
    async consultarMapa(parametros) {
      const resposta = await fetch(`${ENDPOINT_MAPA}${montarQuery(parametros)}`, {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      const envelope = await lerEnvelope<{
        cargas: RespostaDoMapa["cargas"];
        gps_sem_sinal_minutos?: number;
        gerado_em?: string;
      }>(resposta, "Mapa");
      if (!Array.isArray(envelope.data.cargas)) {
        throw new Error("Mapa: resposta sem a lista de cargas.");
      }
      const cargas = envelope.data.cargas;
      return {
        cargas,
        gps_sem_sinal_minutos:
          typeof envelope.data.gps_sem_sinal_minutos === "number"
            ? envelope.data.gps_sem_sinal_minutos
            : 15,
        gerado_em:
          typeof envelope.data.gerado_em === "string"
            ? envelope.data.gerado_em
            : new Date().toISOString(),
        meta: metaDoMapa(envelope.meta, {
          pagina: Number(parametros.pagina ?? 1) || 1,
          limite: Number(parametros.limite ?? 50) || 50,
          total: cargas.length,
          quantidade: cargas.length,
        }),
      };
    },
    async consultarTimeline(cargaId, ordem = "asc") {
      const url = `/api/v1/shipments/${encodeURIComponent(cargaId)}/timeline?ordem=${encodeURIComponent(ordem)}`;
      const resposta = await fetch(url, {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      const envelope = await lerEnvelope<Omit<RespostaTimeline, "meta">>(resposta, "Linha do tempo");
      if (!Array.isArray(envelope.data.eventos)) {
        throw new Error("Linha do tempo: resposta sem eventos.");
      }
      const metaBruta =
        envelope.meta && typeof envelope.meta === "object" && !Array.isArray(envelope.meta)
          ? (envelope.meta as Record<string, unknown>)
          : {};
      return {
        ...envelope.data,
        meta: {
          tem_mais: typeof metaBruta.tem_mais === "boolean" ? metaBruta.tem_mais : false,
          limite: typeof metaBruta.limite === "number" ? metaBruta.limite : 100,
          ordem: metaBruta.ordem === "desc" ? "desc" : ordem,
        },
      };
    },
  };
}
