import { promessasEmAberto, declaracaoDoTurnoSchema } from "@/lib/agent-engine/agent/declaracao";
import { contaComoVenda } from "@/lib/comercial/dashboard";
import { comoMoeda, numeroDoPedido } from "@/lib/format/moeda";
import {
  historicoDeCompra,
  type HistoricoCompra,
  type PedidoParaRadar,
} from "@/lib/comercial/radar-compras";
import { recomendar } from "@/lib/ai/sales-brain/recommend";
import { ROTULO_DO_STATUS, type StatusDoPedido } from "@/lib/schemas/pedidos";
import { tagDeIdioma } from "@/lib/i18n/datas";
import { IDIOMA_PADRAO } from "@/lib/i18n/idiomas";

/**
 * RESUMO EFÊMERO DE HISTÓRICO (O-02 / Plano 05).
 *
 * Função pura: recebe linhas já lidas pela rota e devolve a estrutura fixa dos
 * cinco blocos, cada um com referência e link. NENHUMA escrita, nenhum cache,
 * nenhuma chamada a provedor de IA. A pendência P-4 bloqueia o envio a provedor;
 * a versão atual é montada localmente com as regras que já existem no produto
 * (contaComoVenda, historicoDeCompra, promessasEmAberto, Sales Brain).
 *
 * PII: o resumo é exibido à pessoa que já vê a ficha; o log da rota nunca leva
 * o texto dos blocos nem o termo da consulta — só hash + metadados (P-3).
 */
export type BlocoId =
  | "o_que_comprou"
  | "ultima_interacao"
  | "promessas_em_aberto"
  | "o_que_esta_travado"
  | "proximo_passo_proposto";

export interface LinhaDoResumo {
  texto: string;
  href: string;
  referencia: string;
}

export interface BlocoDoResumo {
  id: BlocoId;
  titulo: string;
  linhas: LinhaDoResumo[];
  sem_informacao_suficiente: boolean;
}

export interface ResumoHistorico {
  contact_id: string;
  nome: string;
  gerado_em: string;
  /** Data/hora já formatada no fuso/idioma do turno (sem código ISO na tela). */
  gerado_em_texto: string;
  efemero: true;
  aviso: string;
  blocos: BlocoDoResumo[];
}

export interface DadosDoResumo {
  contact: {
    id: string;
    display_name: string | null;
    name: string | null;
    last_activity_at: string | null;
  };
  pedidos: Array<{
    id: string;
    numero: number;
    total_cents: number;
    status: string;
    origem: string;
    created_at: string;
  }>;
  ultimaAtividade: {
    id: string;
    type: string;
    performed_at: string;
  } | null;
  ultimaConversa: {
    id: string;
    last_message_at: string | null;
    channel: string;
  } | null;
  checkpoint: {
    id: string;
    declaracao: unknown;
    next_action: string | null;
    created_at: string;
  } | null;
  demandas: Array<{
    id: string;
    assunto: string | null;
    estado: string;
    proximo_passo: string | null;
    aberta_em: string;
  }>;
  hoje: string;
  fuso: string;
  geradoEm: string;
}

export const TITULOS_DOS_BLOCOS: Record<BlocoId, string> = {
  o_que_comprou: "O que comprou",
  ultima_interacao: "Última interação",
  promessas_em_aberto: "Promessas em aberto",
  o_que_esta_travado: "O que está travado",
  proximo_passo_proposto: "Próximo passo proposto",
};

function diaCurto(dia: string): string {
  const [a, m, d] = dia.split("-");
  return a && m && d ? `${d}/${m}/${a}` : dia;
}

function quando(iso: string, fuso: string, tagIdioma: string): string {
  try {
    return new Intl.DateTimeFormat(tagIdioma, {
      timeZone: fuso,
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

const ROTULOS_CANAL: Record<string, string> = {
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  facebook: "Facebook",
  messenger: "Messenger",
  webchat: "Chat do site",
  email: "E-mail",
  sms: "SMS",
};

function rotuloDoCanal(canal: string): string {
  return ROTULOS_CANAL[canal.toLowerCase()] ?? "Canal de mensagem";
}

const ROTULOS_ATIVIDADE: Record<string, string> = {
  message_inbound: "mensagem recebida",
  message_outbound: "mensagem enviada",
  stage_changed: "mudança de etapa",
  lead_created: "negócio criado",
  handoff_triggered: "transferência para atendimento humano",
  send_vetoed: "envio vetado",
};

function rotuloDaAtividade(tipo: string): string {
  return ROTULOS_ATIVIDADE[tipo.toLowerCase()] ?? "atividade registrada";
}

const ROTULOS_DEMANDA: Record<string, string> = {
  aberta: "Aberta",
  em_atendimento: "Em atendimento",
  aguardando_cliente: "Aguardando cliente",
  resolvida: "Resolvida",
  encerrada: "Encerrada",
};

function rotuloDaDemanda(estado: string): string {
  return ROTULOS_DEMANDA[estado.toLowerCase()] ?? "Em andamento";
}

function rotuloDoStatusDoPedido(status: string): string {
  return ROTULO_DO_STATUS[status as StatusDoPedido] ?? "Pedido registrado";
}

/** `DD/MM/AAAA HH:mm` no fuso/idioma do turno, sem vírgula nem ISO. */
function dataHoraCurta(iso: string, fuso: string, tagIdioma: string): string {
  try {
    const partes = new Intl.DateTimeFormat(tagIdioma, {
      timeZone: fuso,
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(new Date(iso));
    const p = Object.fromEntries(partes.map((x) => [x.type, x.value]));
    return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`;
  } catch {
    return iso;
  }
}

function semInfo(id: BlocoId, href: string, referencia: string, texto: string): BlocoDoResumo {
  return {
    id,
    titulo: TITULOS_DOS_BLOCOS[id],
    linhas: [{ texto, href, referencia }],
    sem_informacao_suficiente: true,
  };
}

function blocoDeComprou(
  d: DadosDoResumo,
  h: HistoricoCompra,
  hrefContato: string,
): BlocoDoResumo {
  const validos = d.pedidos
    .filter((p) => contaComoVenda(p.status) && p.created_at.slice(0, 10) <= d.hoje)
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  if (validos.length === 0) {
    return semInfo(
      "o_que_comprou",
      hrefContato,
      "commercial_orders:none",
      "Sem informação suficiente: nenhuma compra válida registrada para este cliente.",
    );
  }
  const linhas: LinhaDoResumo[] = [
    {
      texto: `${h.qtd_pedidos} pedido(s) válido(s) · total ${comoMoeda(h.faturamento_cents, "BRL")} · ticket médio ${comoMoeda(h.ticket_medio_cents, "BRL")}`,
      href: hrefContato,
      referencia: "historicoDeCompra",
    },
    ...validos.slice(0, 3).map((p) => ({
      texto: `${numeroDoPedido(p.numero)} em ${diaCurto(p.created_at.slice(0, 10))} — ${comoMoeda(p.total_cents, "BRL")} (${rotuloDoStatusDoPedido(p.status)})`,
      href: `/app/pedidos/${p.id}`,
      referencia: `commercial_orders:${p.id}`,
    })),
  ];
  return {
    id: "o_que_comprou",
    titulo: TITULOS_DOS_BLOCOS.o_que_comprou,
    linhas,
    sem_informacao_suficiente: false,
  };
}

function blocoUltimaInteracao(
  d: DadosDoResumo,
  hrefContato: string,
  tagIdioma: string,
): BlocoDoResumo {
  const eventos: Array<{ at: string; linha: LinhaDoResumo }> = [];
  if (d.ultimaConversa?.last_message_at) {
    eventos.push({
      at: d.ultimaConversa.last_message_at,
      linha: {
        texto: `Última mensagem em ${quando(d.ultimaConversa.last_message_at, d.fuso, tagIdioma)} (${rotuloDoCanal(d.ultimaConversa.channel)}).`,
        href: `/app/inbox/${d.ultimaConversa.id}`,
        referencia: `conversations:${d.ultimaConversa.id}`,
      },
    });
  }
  if (d.ultimaAtividade) {
    eventos.push({
      at: d.ultimaAtividade.performed_at,
      linha: {
        texto: `Última atividade registrada em ${quando(d.ultimaAtividade.performed_at, d.fuso, tagIdioma)} (${rotuloDaAtividade(d.ultimaAtividade.type)}).`,
        href: hrefContato,
        referencia: `crm_lead_activities:${d.ultimaAtividade.id}`,
      },
    });
  }
  if (eventos.length === 0 && d.contact.last_activity_at) {
    eventos.push({
      at: d.contact.last_activity_at,
      linha: {
        texto: `Última atividade do contato em ${quando(d.contact.last_activity_at, d.fuso, tagIdioma)}.`,
        href: hrefContato,
        referencia: `contacts:${d.contact.id}`,
      },
    });
  }
  if (eventos.length === 0) {
    return semInfo(
      "ultima_interacao",
      hrefContato,
      `contacts:${d.contact.id}`,
      "Sem informação suficiente: nenhuma interação registrada.",
    );
  }
  eventos.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  return {
    id: "ultima_interacao",
    titulo: TITULOS_DOS_BLOCOS.ultima_interacao,
    linhas: [eventos[0]!.linha],
    sem_informacao_suficiente: false,
  };
}

function blocoPromessas(
  d: DadosDoResumo,
  hrefContato: string,
  tagIdioma: string,
): BlocoDoResumo {
  const cp = d.checkpoint;
  if (!cp) {
    return semInfo(
      "promessas_em_aberto",
      hrefContato,
      "lead_checkpoints:none",
      "Sem informação suficiente: nenhum checkpoint recente.",
    );
  }
  const parsed = declaracaoDoTurnoSchema.safeParse(cp.declaracao);
  const declaracao = parsed.success ? parsed.data : null;
  const promessas = promessasEmAberto(declaracao);
  if (promessas.length === 0) {
    return semInfo(
      "promessas_em_aberto",
      hrefContato,
      `lead_checkpoints:${cp.id}`,
      declaracao === null
        ? "Sem informação suficiente: o último checkpoint não tem declaração válida."
        : "Sem informação suficiente: nenhuma promessa em aberto declarada no último checkpoint.",
    );
  }
  return {
    id: "promessas_em_aberto",
    titulo: TITULOS_DOS_BLOCOS.promessas_em_aberto,
    linhas: promessas.map((p) => ({
      texto: p.prazo ? `${p.o_que} (prazo ${quando(p.prazo, d.fuso, tagIdioma)})` : p.o_que,
      href: hrefContato,
      referencia: `lead_checkpoints:${cp.id}`,
    })),
    sem_informacao_suficiente: false,
  };
}

function blocoTravado(d: DadosDoResumo, hrefContato: string): BlocoDoResumo {
  if (d.demandas.length === 0) {
    return semInfo(
      "o_que_esta_travado",
      hrefContato,
      "demandas:none",
      "Sem informação suficiente: nenhuma demanda aberta encontrada.",
    );
  }
  return {
    id: "o_que_esta_travado",
    titulo: TITULOS_DOS_BLOCOS.o_que_esta_travado,
    linhas: d.demandas.map((dem) => ({
      texto: `${dem.assunto?.trim() || "Demanda aberta"} · ${rotuloDaDemanda(dem.estado)}${dem.proximo_passo ? ` · próximo passo: ${dem.proximo_passo}` : " · sem próximo passo"}`,
      href: hrefContato,
      referencia: `demandas:${dem.id}`,
    })),
    sem_informacao_suficiente: false,
  };
}

function blocoProximoPasso(
  d: DadosDoResumo,
  h: HistoricoCompra,
  hrefContato: string,
): BlocoDoResumo {
  const brain = recomendar(h);
  if (brain) {
    return {
      id: "proximo_passo_proposto",
      titulo: TITULOS_DOS_BLOCOS.proximo_passo_proposto,
      linhas: [
        {
          texto: `${brain.recomendacao} ${brain.motivo}`,
          href: hrefContato,
          referencia: "lib/ai/sales-brain/recommend",
        },
      ],
      sem_informacao_suficiente: false,
    };
  }
  const pendente = d.demandas.find((x) => x.proximo_passo?.trim());
  if (pendente) {
    return {
      id: "proximo_passo_proposto",
      titulo: TITULOS_DOS_BLOCOS.proximo_passo_proposto,
      linhas: [
        {
          texto: `Próximo passo registrado na demanda: ${pendente.proximo_passo!.trim()}`,
          href: hrefContato,
          referencia: `demandas:${pendente.id}`,
        },
      ],
      sem_informacao_suficiente: false,
    };
  }
  if (d.checkpoint?.next_action?.trim()) {
    return {
      id: "proximo_passo_proposto",
      titulo: TITULOS_DOS_BLOCOS.proximo_passo_proposto,
      linhas: [
        {
          texto: `Próximo passo do último checkpoint: ${d.checkpoint.next_action.trim()}`,
          href: hrefContato,
          referencia: `lead_checkpoints:${d.checkpoint.id}`,
        },
      ],
      sem_informacao_suficiente: false,
    };
  }
  return semInfo(
    "proximo_passo_proposto",
    hrefContato,
    "proximo_passo:none",
    "Sem informação suficiente: nenhuma regra atual ou registro aponta próximo passo.",
  );
}

export function montarResumoHistorico(
  d: DadosDoResumo,
  tagIdioma: string = tagDeIdioma(IDIOMA_PADRAO),
): ResumoHistorico {
  const hrefContato = `/app/contacts/${d.contact.id}`;
  const pedidosParaRadar: PedidoParaRadar[] = d.pedidos.map((p) => ({
    id: p.id,
    contact_id: d.contact.id,
    total_cents: p.total_cents,
    status: p.status,
    origem: p.origem,
    created_at: p.created_at,
  }));
  const h = historicoDeCompra(pedidosParaRadar, d.contact.id, d.hoje, d.fuso);
  return {
    contact_id: d.contact.id,
    nome: d.contact.display_name ?? d.contact.name ?? "Cliente",
    gerado_em: d.geradoEm,
    gerado_em_texto: dataHoraCurta(d.geradoEm, d.fuso, tagIdioma),
    efemero: true,
    aviso:
      "Resumo montado localmente a partir dos dados do sistema — confira. Nada foi salvo.",
    blocos: [
      blocoDeComprou(d, h, hrefContato),
      blocoUltimaInteracao(d, hrefContato, tagIdioma),
      blocoPromessas(d, hrefContato, tagIdioma),
      blocoTravado(d, hrefContato),
      blocoProximoPasso(d, h, hrefContato),
    ],
  };
}

/** Texto para o painel do assistente (mesmos blocos, sem códigos internos). */
export function resumoEmTexto(r: ResumoHistorico): string {
  return [
    `Resumo de ${r.nome}`,
    `Montado em ${r.gerado_em_texto} — confira. Nada foi salvo.`,
    ...r.blocos.flatMap((b) => [`${b.titulo}:`, ...b.linhas.map((l) => `• ${l.texto}`)]),
  ].join("\n");
}
