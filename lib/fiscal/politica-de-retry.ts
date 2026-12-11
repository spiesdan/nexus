/**
 * A POLÍTICA DE RETRY DO SIDECAR FISCAL — resposta da SEFAZ não se repete.
 *
 * Uma resposta da SEFAZ (cStat preenchido, inclusive `ok:false`) é RESULTADO:
 * repetir 217/101/539/656 só gasta o prazo e pode virar consumo indevido.
 * Retry existe para o que não chegou a ser resposta: rede, timeout e 5xx do
 * transporte. No máximo duas tentativas, backoff curto (≤2 s) com jitter.
 *
 * 656 não é retry: é espera de 60 min (`BACKOFF_656_MS` em `entrada-sync`), que
 * reagenda a sincronização. Aqui só se devolve o corpo para quem decide.
 *
 * O caminho do USUÁRIO não retenta: sem resposta, a proposta expira e o humano
 * decide. O teto por chave (1 a cada 30 s) e por organização evita que um laço
 * de tela vire rajada na SEFAZ; o disjuntor abre após 3 falhas de transporte
 * seguidas por 60 s (certificado vencido e sidecar fora caem aqui).
 */

export const MAX_TENTATIVAS = 2;
export const BACKOFF_MAX_MS = 2_000;
export const INTERVALO_POR_CHAVE_MS = 30_000;
export const LIMITE_POR_ORG_POR_MINUTO = 10;
export const FALHAS_PARA_ABRIR_DISJUNTOR = 3;
export const DISJUNTOR_ABERTO_MS = 60_000;

export interface RespostaDoTransporte<T> {
  corpo: T | null;
  status: number | null;
  /** Rede fora, timeout ou corpo que não é JSON. */
  falhaDeTransporte: boolean;
}

export type DecisaoDeRetry = "retentar" | "parar";

/** Só transporte/timeout/5xx retenta. Corpo da SEFAZ e 4xx são finais. */
export function decidirRetry(resposta: RespostaDoTransporte<unknown>): DecisaoDeRetry {
  if (resposta.falhaDeTransporte) return "retentar";
  if (resposta.status !== null && resposta.status >= 500) return "retentar";
  return "parar";
}

/** Backoff exponencial curto com jitter; nunca acima de 2 s. */
export function esperaAntesDaTentativa(tentativa: number, aleatorio = Math.random): number {
  const base = Math.min(BACKOFF_MAX_MS, 250 * 2 ** Math.max(0, tentativa - 1));
  return base + Math.floor(aleatorio() * 100);
}

interface EstadoDoControle {
  ultimaPorChave: Map<string, number>;
  janelaPorOrg: Map<string, number[]>;
  falhasSeguidasPorOrg: Map<string, number>;
  disjuntorAbertoAte: Map<string, number>;
}

export interface ControleDeConsultas {
  permitir(orgId: string, chave: string, agora?: number): { ok: true } | { ok: false; motivo: string };
  registrarSucesso(orgId: string): void;
  registrarFalhaDeTransporte(orgId: string, agora?: number): void;
  resetar(): void;
}

export function criarControleDeConsultas(): ControleDeConsultas {
  const estado: EstadoDoControle = {
    ultimaPorChave: new Map(),
    janelaPorOrg: new Map(),
    falhasSeguidasPorOrg: new Map(),
    disjuntorAbertoAte: new Map(),
  };

  return {
    permitir(orgId, chave, agora = Date.now()) {
      const abertoAte = estado.disjuntorAbertoAte.get(orgId) ?? 0;
      if (agora < abertoAte) {
        return { ok: false, motivo: "Disjuntor aberto: sidecar/certificado falhando. Aguarde antes de consultar." };
      }

      const ultima = estado.ultimaPorChave.get(chave);
      if (ultima !== undefined && agora - ultima < INTERVALO_POR_CHAVE_MS) {
        return { ok: false, motivo: "Consulta repetida para a mesma chave em menos de 30 s." };
      }

      const janela = (estado.janelaPorOrg.get(orgId) ?? []).filter((t) => agora - t < 60_000);
      if (janela.length >= LIMITE_POR_ORG_POR_MINUTO) {
        return { ok: false, motivo: "Limite de consultas por organização por minuto atingido." };
      }

      janela.push(agora);
      estado.janelaPorOrg.set(orgId, janela);
      estado.ultimaPorChave.set(chave, agora);
      return { ok: true };
    },

    registrarSucesso(orgId) {
      estado.falhasSeguidasPorOrg.set(orgId, 0);
      estado.disjuntorAbertoAte.delete(orgId);
    },

    registrarFalhaDeTransporte(orgId, agora = Date.now()) {
      const falhas = (estado.falhasSeguidasPorOrg.get(orgId) ?? 0) + 1;
      estado.falhasSeguidasPorOrg.set(orgId, falhas);
      if (falhas >= FALHAS_PARA_ABRIR_DISJUNTOR) {
        estado.disjuntorAbertoAte.set(orgId, agora + DISJUNTOR_ABERTO_MS);
        estado.falhasSeguidasPorOrg.set(orgId, 0);
      }
    },

    resetar() {
      estado.ultimaPorChave.clear();
      estado.janelaPorOrg.clear();
      estado.falhasSeguidasPorOrg.clear();
      estado.disjuntorAbertoAte.clear();
    },
  };
}

/** Um controle por processo; testes criam o próprio. */
export const controleDeConsultas = criarControleDeConsultas();
