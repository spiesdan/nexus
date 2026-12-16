/**
 * CARTEIRA — ações de escrita (F2b) e contrato de apresentação.
 *
 * A tela não conhece HTTP: ela recebe `AcoesDaCarteira` e mostra o resultado.
 * O que precisa ser verdade em qualquer lugar mora aqui:
 *  - WhatsApp é link `https://wa.me/<E164 só dígitos>` em nova aba, sem
 *    mensagem padrão e sem `window.open`; contato anonimizado (LGPD) nunca
 *    expõe telefone, e sem telefone válido o botão fica desabilitado com motivo;
 *  - lote tem teto de 50, igual ao `CARTEIRA_BULK_MAX` do servidor;
 *  - status rápido só muda por ação explícita e confirmada da pessoa — nunca
 *    como efeito colateral de abrir o WhatsApp ou registrar uma tentativa.
 */
import { canonicalPhoneBR } from "@/lib/channels/phone-variants";
import type { CarteiraStatus } from "@/lib/contacts/carteira";

/** Mesmo teto do `CARTEIRA_BULK_MAX` (lib/schemas/contacts.ts) e do bulk de atividades. */
export const LIMITE_DO_LOTE_CARTEIRA = 50;

export type MotivoWhatsappIndisponivel = "anonimizado" | "sem_telefone" | "invalido";

export type ResultadoWhatsappContato =
  | { ok: true; href: string; numero: string }
  | { ok: false; motivo: MotivoWhatsappIndisponivel; explicacao: string };

const EXPLICACAO_WHATSAPP: Record<MotivoWhatsappIndisponivel, string> = {
  anonimizado: "Contato anonimizado (LGPD) não tem telefone disponível.",
  sem_telefone: "Sem telefone cadastrado para WhatsApp.",
  invalido: "Telefone inválido para WhatsApp.",
};

function invalido(motivo: MotivoWhatsappIndisponivel): ResultadoWhatsappContato {
  return { ok: false, motivo, explicacao: EXPLICACAO_WHATSAPP[motivo] };
}

/**
 * Link real de WhatsApp para um contato.
 *
 * `wa.me` exige o número em dígitos, com DDI e DDD, sem `+`, sem zeros à
 * esquerda e sem parênteses. O E.164 canônico do CRM (`+5542...`) é a fonte;
 * a URL nunca carrega `text=`/`phone=` — quem digita a mensagem é a pessoa.
 */
export function whatsappDoContato(contato: {
  phone_number?: string | null;
  is_anonymized?: boolean | null;
}): ResultadoWhatsappContato {
  if (contato.is_anonymized) return invalido("anonimizado");
  const bruto = (contato.phone_number ?? "").trim();
  if (!bruto) return invalido("sem_telefone");

  const canonico = canonicalPhoneBR(bruto);
  const digitos = canonico.replace(/\D/g, "");
  if (digitos.length < 10 || digitos.length > 15) return invalido("invalido");
  // Brasil: 55 + DDD (2) + local (8 ou 9). Um "55" com menos de 12 dígitos é
  // número truncado, não fixo de outro país.
  if (digitos.startsWith("55") && digitos.length < 12) return invalido("invalido");

  return { ok: true, href: `https://wa.me/${digitos}`, numero: canonico };
}

/**
 * Mantém a seleção dentro do teto do lote, sem duplicar IDs e preservando a
 * ordem escolhida. Devolve também quantos ficaram de fora.
 */
export function limitarSelecao(
  atuais: readonly string[],
  novos: readonly string[],
  limite: number = LIMITE_DO_LOTE_CARTEIRA,
): { ids: string[]; cortados: number } {
  const vistos = new Set(atuais);
  const ids = [...atuais];
  let cortados = 0;
  for (const id of novos) {
    if (vistos.has(id)) continue;
    if (ids.length >= limite) {
      cortados += 1;
      continue;
    }
    vistos.add(id);
    ids.push(id);
  }
  return { ids, cortados };
}

export type TipoDeTentativa = "visita" | "ligacao" | "whatsapp" | "email" | "outro";

export interface DadosDaTentativa {
  tipo: TipoDeTentativa;
  resultado?: string;
  observacao?: string;
  /** ISO 8601 com fuso (o dia escolhido ao meio-dia local vira instante). */
  ocorrida_em: string;
}

export interface DadosDaProximaAcao {
  /** `null` limpa a data; a nota segue a mesma regra. */
  em: string | null;
  nota: string | null;
}

export interface ResultadoDeAcaoDaCarteira {
  ok: boolean;
  erro?: string;
  atualizados?: number;
  ignorados?: number;
  naoEncontrados?: number;
  criados?: number;
  falhas?: number;
}

/**
 * O que o componente apresentacional recebe do contêiner (`_client.tsx`).
 * Funções assíncronas: o diálogo só fecha depois do resultado.
 */
export interface AcoesDaCarteira {
  alterarStatus: (ids: string[], status: CarteiraStatus) => Promise<ResultadoDeAcaoDaCarteira>;
  registrarTentativa: (
    ids: string[],
    dados: DadosDaTentativa,
  ) => Promise<ResultadoDeAcaoDaCarteira>;
  atualizarProximaAcao: (
    ids: string[],
    dados: DadosDaProximaAcao,
  ) => Promise<ResultadoDeAcaoDaCarteira>;
}

/** Ações neutras para testes/preview: confirmam sem tocar em rede. */
export const ACOES_DA_CARTEIRA_NEUTRAS: AcoesDaCarteira = {
  alterarStatus: async (ids) => ({ ok: true, atualizados: ids.length, ignorados: 0, naoEncontrados: 0 }),
  registrarTentativa: async (ids) => ({ ok: true, criados: ids.length, ignorados: 0, naoEncontrados: 0 }),
  atualizarProximaAcao: async (ids) => ({ ok: true, atualizados: ids.length, falhas: 0 }),
};

/** Soma os baldes de um lote para o texto de retorno único. */
export function textoDoResultado(ids: number, r: ResultadoDeAcaoDaCarteira): string {
  const partes: string[] = [];
  const total = r.atualizados ?? r.criados ?? ids;
  partes.push(`${total} ${total === 1 ? "cliente" : "clientes"}`);
  if (r.ignorados) partes.push(`${r.ignorados} ignorado${r.ignorados === 1 ? "" : "s"} (anonimizado${r.ignorados === 1 ? "" : "s"})`);
  if (r.naoEncontrados) partes.push(`${r.naoEncontrados} não encontrado${r.naoEncontrados === 1 ? "" : "s"}`);
  if (r.falhas) partes.push(`${r.falhas} com falha`);
  return partes.join(", ");
}
