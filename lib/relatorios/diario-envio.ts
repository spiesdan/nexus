/**
 * ENVIO DO RELATÓRIO DAS 18:00 — um por organização e por dia.
 *
 * O texto e a conta vêm de `lib/relatorios/diario.ts`, o mesmo que a tool MCP
 * `crm_daily_report` usa. Aqui ficam só as decisões do envio:
 *
 * - **Quem recebe** está em `organizations.settings.relatorio_diario`
 *   (`{ ativo, telefone, nome }`). Nada de telefone cravado no produto: o mesmo
 *   código atende qualquer instalação, e quem não configurou não recebe nada.
 * - **Quando**: a partir das 18:00 no fuso da organização. O cron bate a cada
 *   10 minutos, então a mensagem sai no primeiro tick depois das 18:00 — e um
 *   tick que falhou é tentado de novo, no mesmo dia, em vez de sumir.
 * - **Uma vez por dia**: `daily_report_sends` tem unique (organização, dia).
 *   A linha nasce `enviando` antes do envio; só vira `enviado` depois do
 *   provedor aceitar. `falhou` libera a próxima tentativa; `enviando` recente
 *   bloqueia (evita dois ticks simultâneos), e `enviando` velho é retomado.
 * - **Sem canal, sem mentira**: sem sessão pronta, o resultado é `sem_sessao` e
 *   a linha fica `falhou` com o motivo. Nunca "enviado" sem `message_id`.
 *
 * O contato "Boss" é resolvido pelo telefone e criado na primeira vez, para o
 * envio não depender de alguém cadastrá-lo à mão.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import { ensureConversation, sessaoProntaParaEnvio } from "@/lib/automation/start-conversation";
import {
  capabilitiesOf,
  DEFAULT_CHANNEL_PROVIDER,
  type ChannelProvider,
} from "@/lib/channels/capabilities";
import { canonicalPhoneBR, phoneLookupVariants } from "@/lib/channels/phone-variants";
import { comoMoeda } from "@/lib/format/moeda";
import { logger } from "@/lib/logger";
import { diaNoFuso } from "@/lib/comercial/inteligencia";
import { fusoValido } from "@/lib/comercial/visao-do-mes";
import { montarRelatorioDiario, type RelatorioDiario } from "./diario";

/** A hora local a partir da qual o relatório pode sair. */
export const HORA_DO_RELATORIO = 18;

/** Depois disso, um envio preso em `enviando` pode ser retomado. */
const MINUTOS_TRAVADO = 30;

export interface ConfigDoRelatorio {
  ativo: true;
  telefone: string;
  nome: string;
}

export interface ResultadoDoEnvio {
  organizationId: string;
  status:
    | "enviado"
    | "ja_enviado"
    | "desligado"
    | "aguardando"
    | "em_andamento"
    | "sem_sessao"
    | "sem_janela"
    | "falhou";
  messageId?: string;
  erro?: string;
}

/**
 * Lê a configuração da organização. Qualquer coisa fora do contrato = desligado;
 * a chave ausente é o caso normal de quem nunca ativou.
 */
export function lerConfigDoRelatorio(settings: unknown): ConfigDoRelatorio | null {
  const bruto = (settings as { relatorio_diario?: unknown } | null)?.relatorio_diario;
  if (!bruto || typeof bruto !== "object") return null;
  const obj = bruto as Record<string, unknown>;
  if (obj.ativo !== true) return null;
  const telefone = typeof obj.telefone === "string" ? obj.telefone.trim() : "";
  if (!telefone) return null;
  return {
    ativo: true,
    telefone,
    nome: typeof obj.nome === "string" && obj.nome.trim() ? obj.nome.trim() : "Boss",
  };
}

/** A hora cheia no fuso, 0–23. `h23` evita o "24" da meia-noite. */
export function horaNoFuso(iso: string, fuso: string): number {
  return Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: fuso,
      hour: "2-digit",
      hourCycle: "h23",
    }).format(new Date(iso)),
  );
}

function moeda(cents: number): string {
  return comoMoeda(cents, "BRL");
}

/**
 * O texto que chega no WhatsApp. Blocos curtos e números com vírgula: é para
 * ler no celular, não para auditar no desktop.
 */
export function textoDoRelatorio(r: RelatorioDiario): string {
  const linhas: string[] = [];
  linhas.push(`*Relatório do dia — ${r.data_referencia}*`);
  linhas.push("");
  linhas.push(`*Vendas:* ${moeda(r.vendas.total_cents)} em ${r.vendas.qtd} pedido(s)`);
  const cidades = r.vendas.por_cidade;
  const CIDADES_VISIVEIS = 6;
  for (const cidade of cidades.slice(0, CIDADES_VISIVEIS)) {
    const uf = cidade.uf ? `/${cidade.uf}` : "";
    linhas.push(`• ${cidade.cidade}${uf}: ${moeda(cidade.total_cents)} (${cidade.qtd})`);
  }
  // O corte não pode esconder venda: o resto entra somado, para a leitura
  // fechar com o total do bloco de vendas.
  const restantes = cidades.slice(CIDADES_VISIVEIS);
  if (restantes.length > 0) {
    const totalRestante = restantes.reduce((soma, c) => soma + c.total_cents, 0);
    linhas.push(`• +${restantes.length} cidades: ${moeda(totalRestante)}`);
  }
  if (r.vendas.por_forma_pagamento.length > 0) {
    linhas.push(
      `*Pagamento:* ${r.vendas.por_forma_pagamento
        .map((f) => `${f.chave} ${moeda(f.total_cents)} (${f.qtd})`)
        .join(" · ")}`,
    );
  }

  linhas.push("");
  linhas.push(
    `*Atividade:* ${r.atividade.pedidos_criados} pedido(s) criado(s) · ` +
      `${r.atividade.notas_emitidas} nota(s) emitida(s) · ` +
      `${r.atividade.clientes_novos} cliente(s) novo(s) · ` +
      `${r.atividade.conversas_atendidas} conversa(s) atendida(s)`,
  );

  const impostos =
    r.notas.impostos_cents === null ? "impostos indisponíveis" : `impostos ${moeda(r.notas.impostos_cents)}`;
  linhas.push(`*Notas:* ${r.notas.qtd} autorizada(s) · ${moeda(r.notas.total_cents)} · ${impostos}`);
  if (r.notas.impostos_motivo) linhas.push(`_${r.notas.impostos_motivo}_`);

  linhas.push(
    `*Mês até agora:* ${moeda(r.mes_ate_agora.total_cents)} em ${r.mes_ate_agora.qtd} pedido(s)`,
  );

  linhas.push(
    `*Campanhas:* ${r.campanhas.ativas} ativa(s) · ` +
      `${r.campanhas.contatos_abordados_hoje} abordado(s) hoje · ` +
      `${r.campanhas.respostas_hoje} resposta(s)`,
  );

  return linhas.join("\n");
}

async function garantirContatoDoDono(
  admin: SupabaseClient,
  orgId: string,
  config: ConfigDoRelatorio,
): Promise<string> {
  const canonico = canonicalPhoneBR(config.telefone);
  const variantes = phoneLookupVariants(canonico);
  const { data: existente, error: erroBusca } = await admin
    .from("contacts")
    .select("id")
    .eq("organization_id", orgId)
    .in("phone_number", variantes)
    .limit(1)
    .maybeSingle();
  if (erroBusca) throw new Error(`buscar_contato_falhou: ${erroBusca.message}`);
  if (existente) return (existente as { id: string }).id;

  const { data: criado, error: erroCriacao } = await admin
    .from("contacts")
    .insert({
      organization_id: orgId,
      display_name: config.nome,
      phone_number: canonico,
      source: "relatorio_diario",
    })
    .select("id")
    .maybeSingle();
  if (erroCriacao) throw new Error(`criar_contato_falhou: ${erroCriacao.message}`);
  if (!criado) throw new Error("criar_contato_falhou: linha não voltou");
  logger.info("[relatorio-diario] contato do dono criado", {
    organizationId: orgId,
    contactId: (criado as { id: string }).id,
  });
  return (criado as { id: string }).id;
}

interface LinhaDoEnvio {
  id: string;
  status: string;
  updated_at: string;
}

/** Abre (ou retoma) a linha do dia. Só quem abre envia. */
async function abrirEnvio(
  admin: SupabaseClient,
  orgId: string,
  dia: string,
  agora: Date,
): Promise<{ id: string; podeEnviar: boolean; motivo?: ResultadoDoEnvio["status"] }> {
  const { data: criada, error } = await admin
    .from("daily_report_sends")
    .insert({ organization_id: orgId, dia, status: "enviando" })
    .select("id")
    .maybeSingle();

  if (!error && criada) return { id: (criada as { id: string }).id, podeEnviar: true };
  if (error && (error as { code?: string }).code !== "23505") {
    throw new Error(`abrir_envio_falhou: ${error.message}`);
  }

  const { data: existente, error: erroLeitura } = await admin
    .from("daily_report_sends")
    .select("id, status, updated_at")
    .eq("organization_id", orgId)
    .eq("dia", dia)
    .maybeSingle();
  if (erroLeitura) throw new Error(`ler_envio_falhou: ${erroLeitura.message}`);
  if (!existente) return { id: "", podeEnviar: false, motivo: "em_andamento" };

  const linha = existente as LinhaDoEnvio;
  if (linha.status === "enviado") return { id: linha.id, podeEnviar: false, motivo: "ja_enviado" };

  const idadeMin = (agora.getTime() - Date.parse(linha.updated_at)) / 60000;
  const travadoVelho = linha.status === "enviando" && idadeMin > MINUTOS_TRAVADO;
  if (linha.status !== "falhou" && !travadoVelho) {
    return { id: linha.id, podeEnviar: false, motivo: "em_andamento" };
  }

  const { data: tomada } = await admin
    .from("daily_report_sends")
    .update({ status: "enviando", erro: null, updated_at: agora.toISOString() })
    .eq("id", linha.id)
    .eq("status", linha.status)
    .select("id")
    .maybeSingle();
  if (!tomada) return { id: linha.id, podeEnviar: false, motivo: "em_andamento" };
  return { id: linha.id, podeEnviar: true };
}

/**
 * A janela de conversa do canal: no WhatsApp oficial, texto livre só é ENTREGUE
 * dentro de 24h desde a última mensagem do contato. O envio é aceito (200) e a
 * entrega é recusada depois — então "sem janela" não pode virar "enviado".
 *
 * A pergunta é de CAPACIDADE (`freeformOutsideWindow`), não de provider: quem
 * conhece a diferença entre os canais é `lib/channels`, e a feature só pergunta
 * o que o canal permite.
 */
const JANELA_DE_CONVERSA_MS = 24 * 60 * 60 * 1000;

async function janelaLivreParaTexto(
  admin: SupabaseClient,
  sessionId: string,
  conversationId: string,
  agora: Date,
): Promise<{ ok: true } | { ok: false; motivo: string }> {
  const { data: sessao } = await admin
    .from("channel_sessions")
    .select("provider")
    .eq("id", sessionId)
    .maybeSingle();
  const providerBruto = (sessao as { provider?: string | null } | null)?.provider ?? DEFAULT_CHANNEL_PROVIDER;
  let capacidades;
  try {
    capacidades = capabilitiesOf(providerBruto as ChannelProvider);
  } catch {
    capacidades = capabilitiesOf(DEFAULT_CHANNEL_PROVIDER);
  }
  if (capacidades.freeformOutsideWindow) return { ok: true };

  const { data: conversa } = await admin
    .from("conversations")
    .select("last_inbound_at")
    .eq("id", conversationId)
    .maybeSingle();
  const ultimo = (conversa as { last_inbound_at?: string | null } | null)?.last_inbound_at ?? null;
  if (ultimo && agora.getTime() - Date.parse(ultimo) < JANELA_DE_CONVERSA_MS) {
    return { ok: true };
  }
  return {
    ok: false,
    motivo:
      `janela de 24h fechada: este canal não entrega texto livre sem o contato ter ` +
      `mandado mensagem nas últimas 24h (provider ${providerBruto}). ` +
      `É preciso um template aprovado ou uma mensagem do próprio dono para reabrir.`,
  };
}

/**
 * Envia o relatório do dia para a organização, se ela pediu e se já passou das
 * 18:00 locais. Devolve o status real: nunca "enviado" sem o provedor aceitar.
 */
export async function enviarRelatorioDiario(args: {
  admin: SupabaseClient;
  organizationId: string;
  agora?: Date;
}): Promise<ResultadoDoEnvio> {
  const { admin, organizationId } = args;
  const agora = args.agora ?? new Date();

  const { data: org, error: erroOrg } = await admin
    .from("organizations")
    .select("timezone, settings")
    .eq("id", organizationId)
    .maybeSingle();
  if (erroOrg) throw new Error(`ler_organizacao_falhou: ${erroOrg.message}`);
  if (!org) return { organizationId, status: "falhou", erro: "organização não encontrada" };

  const config = lerConfigDoRelatorio((org as { settings?: unknown }).settings);
  if (!config) return { organizationId, status: "desligado" };

  const fuso = fusoValido((org as { timezone?: string | null }).timezone ?? null);
  if (horaNoFuso(agora.toISOString(), fuso) < HORA_DO_RELATORIO) {
    return { organizationId, status: "aguardando" };
  }

  const dia = diaNoFuso(agora.toISOString(), fuso);
  const envio = await abrirEnvio(admin, organizationId, dia, agora);
  if (!envio.podeEnviar) {
    return { organizationId, status: envio.motivo ?? "em_andamento" };
  }

  try {
    const relatorio = await montarRelatorioDiario({ supabase: admin, orgId: organizationId, dia });
    const contactId = await garantirContatoDoDono(admin, organizationId, config);
    const sessionId = await sessaoProntaParaEnvio(admin, organizationId);
    if (!sessionId) {
      await admin
        .from("daily_report_sends")
        .update({
          status: "falhou",
          erro: "sem sessão de canal pronta para envio",
          updated_at: new Date().toISOString(),
        })
        .eq("id", envio.id);
      return { organizationId, status: "sem_sessao", erro: "sem sessão de canal pronta" };
    }

    const conversationId = await ensureConversation(admin, organizationId, contactId, sessionId);
    const janela = await janelaLivreParaTexto(admin, sessionId, conversationId, agora);
    if (!janela.ok) {
      await admin
        .from("daily_report_sends")
        .update({
          status: "falhou",
          erro: janela.motivo.slice(0, 500),
          contact_id: contactId,
          conversation_id: conversationId,
          updated_at: new Date().toISOString(),
        })
        .eq("id", envio.id);
      logger.warn("[relatorio-diario] sem janela de conversa", { organizationId, dia, motivo: janela.motivo });
      return { organizationId, status: "sem_janela", erro: janela.motivo };
    }

    const mensagem = await sendMessageHandler(
      admin,
      {
        organization_id: organizationId,
        actor: { type: "webhook_source", id: `relatorio-diario:${dia}` },
        requestId: `relatorio-diario:${organizationId}:${dia}`,
      },
      { conversation_id: conversationId, type: "text", body: textoDoRelatorio(relatorio) },
    );

    // O handler NÃO lança em falha de canal: ele devolve a mensagem com
    // `status` failed/queued. Gravar "enviado" sem olhar o status transformava
    // falha em sucesso e travava o retry do dia (a unique org+dia já existia).
    // Só `sent` e `sending` (aguardando ack) contam como saiu.
    const enviado = mensagem.status === "sent" || mensagem.status === "sending";
    if (!enviado) {
      const fila = (mensagem.metadata as { queued_reason?: string } | null)?.queued_reason;
      const motivo =
        mensagem.error_message?.trim() ||
        fila ||
        `mensagem ficou com status ${mensagem.status ?? "desconhecido"}`;

      await admin
        .from("daily_report_sends")
        .update({
          status: "falhou",
          contact_id: contactId,
          conversation_id: conversationId,
          message_id: mensagem.id,
          erro: motivo.slice(0, 500),
          updated_at: new Date().toISOString(),
        })
        .eq("id", envio.id);

      logger.warn("[relatorio-diario] canal não confirmou o envio", {
        organizationId,
        dia,
        messageId: mensagem.id,
        status: mensagem.status,
        erro: motivo,
      });
      return { organizationId, status: "falhou", erro: motivo };
    }

    await admin
      .from("daily_report_sends")
      .update({
        status: "enviado",
        contact_id: contactId,
        conversation_id: conversationId,
        message_id: mensagem.id,
        erro: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", envio.id);

    logger.info("[relatorio-diario] enviado", {
      organizationId,
      dia,
      messageId: mensagem.id,
    });
    return { organizationId, status: "enviado", messageId: mensagem.id };
  } catch (err) {
    const erro = err instanceof Error ? err.message : String(err);
    await admin
      .from("daily_report_sends")
      .update({ status: "falhou", erro: erro.slice(0, 500), updated_at: new Date().toISOString() })
      .eq("id", envio.id);
    logger.error("[relatorio-diario] falhou", { organizationId, dia, erro });
    return { organizationId, status: "falhou", erro };
  }
}
