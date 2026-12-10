/**
 * A chave `settings.relatorio_diario` tem UM dono de leitura e UM de escrita.
 *
 * - `lerEstadoDoRelatorio` é o que a tela vê (GET) e o que o formulário
 *   reidrata. Chave ausente ou torta = desligado, nunca exceção: num jsonb
 *   escrito à mão é normal encontrar lixo, e uma tela que estoura por causa
 *   disso é pior que uma tela que mostra "desligado".
 * - `mesclarRelatorioNosSettings` é a escrita: faz merge em DOIS níveis,
 *   preservando as demais chaves de `settings` (branding, routing, fiscal…).
 *   Trocar o objeto inteiro apagaria configuração de outra frente — o mesmo
 *   erro que a rota de atendimento documenta (issue #144).
 *
 * O motor de envio continua lendo por `lerConfigDoRelatorio`
 * (`lib/relatorios/diario-envio.ts`), que exige `ativo === true` e telefone
 * preenchido. Aqui não duplicamos essa decisão: só descrevemos o estado salvo.
 */
import { maskPhone } from "@/lib/lgpd/mask";

import type { RelatorioDiarioPatch } from "@/lib/schemas/relatorio-diario";

export interface EstadoDoRelatorio {
  ativo: boolean;
  /** E.164 canônico, ou null quando nunca foi configurado. */
  telefone: string | null;
  nome: string | null;
}

const DESLIGADO: EstadoDoRelatorio = { ativo: false, telefone: null, nome: null };

export function lerEstadoDoRelatorio(settings: unknown): EstadoDoRelatorio {
  const bruto = (settings as { relatorio_diario?: unknown } | null)?.relatorio_diario;
  if (!bruto || typeof bruto !== "object") return { ...DESLIGADO };
  const obj = bruto as Record<string, unknown>;
  const telefone = typeof obj.telefone === "string" ? obj.telefone.trim() : "";
  const nome = typeof obj.nome === "string" ? obj.nome.trim() : "";
  return {
    ativo: obj.ativo === true,
    telefone: telefone || null,
    nome: nome || null,
  };
}

/**
 * Aplica um PATCH parcial sobre o estado salvo. Campo ausente preserva o valor;
 * campo presente (inclusive telefone novo) substitui. Não valida combinação —
 * quem sabe se o telefone existe é o estado resultante, e essa decisão é da rota
 * (ligar sem telefone é 409, não erro de schema).
 */
export function resolverProximoEstado(
  atual: EstadoDoRelatorio,
  patch: RelatorioDiarioPatch,
): EstadoDoRelatorio {
  return {
    ativo: patch.ativo ?? atual.ativo,
    telefone: patch.telefone ?? atual.telefone,
    nome: patch.nome ?? atual.nome,
  };
}

/**
 * Devolve o `settings` inteiro com a chave do relatório substituída.
 *
 * `settings` que não é objeto vira `{}` em vez de lançar: a leitura já falhou
 * uma vez no banco se isso acontecer, e o PATCH só chega aqui depois de ler a
 * linha com sucesso.
 */
export function mesclarRelatorioNosSettings(
  settings: unknown,
  estado: EstadoDoRelatorio,
): Record<string, unknown> {
  const atuais =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>)
      : {};
  return {
    ...atuais,
    relatorio_diario: {
      ativo: estado.ativo,
      telefone: estado.telefone,
      nome: estado.nome,
    },
  };
}

export function estadoParaTela(estado: EstadoDoRelatorio): EstadoDoRelatorio {
  return { ativo: estado.ativo, telefone: maskPhone(estado.telefone), nome: estado.nome };
}
