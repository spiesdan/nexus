/**
 * Capacidades FISCAIS de leitura — a nota emitida, o item e o evento da SEFAZ.
 *
 * O catálogo não tinha nenhuma tool fiscal: o dono perguntava "qual foi a
 * última nota?" e o agente respondia que não sabia. Aqui só se LÊ o que já
 * existe (`invoices`, itens do XML autorizado e `fiscal_events`); nada emite,
 * cancela ou corrige.
 *
 * Service role bypassa RLS: toda query filtra `organization_id` vindo de
 * `ctx.organizationId` (token/cookie), nunca do input do modelo.
 *
 * `fiscal_documents` não existe neste banco: as notas emitidas moram em
 * `invoices`, os itens no próprio XML (procNFe) e os eventos em
 * `fiscal_events`. Itens de nota RECEBIDA ficam em `fiscal_document_items`,
 * que não é a fonte desta frente.
 */
import { z } from "zod";

import { extremosDoPeriodo } from "@/lib/comercial/janela-do-dia";
import { diaNoFuso } from "@/lib/comercial/inteligencia";
import { fusoValido } from "@/lib/comercial/visao-do-mes";
import { rotuloDoContato } from "@/lib/contacts/rotulo-do-contato";

import type { McpContext, McpToolDefinition } from "../types";

// ---------------------------------------------------------------------------
// leitura do XML (o snapshot autorizado, sem estimativa)
// ---------------------------------------------------------------------------

/** "1.234,56" ou "1234.56" → centavos; null quando não dá para ler. */
function centavos(valor: string | undefined | null): number | null {
  if (!valor) return null;
  const limpo = valor.replace(/[^\d.,-]/g, "");
  if (!limpo) return null;
  const normalizado = limpo.includes(",") ? limpo.replace(/\./g, "").replace(",", ".") : limpo;
  const n = Number(normalizado);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

function numeroDecimal(valor: string | undefined | null): number {
  if (!valor) return 0;
  const limpo = valor.replace(/[^\d.,-]/g, "");
  const n = Number(limpo.includes(",") ? limpo.replace(/\./g, "").replace(",", ".") : limpo);
  return Number.isFinite(n) ? n : 0;
}

function tag(xml: string, nome: string): string | null {
  return new RegExp(`<${nome}[^>]*>([^<]*)</${nome}>`).exec(xml)?.[1]?.trim() ?? null;
}

/** Impostos do ICMSTot: ICMС + IPI + PIS + COFINS. Null com motivo se faltar. */
function impostosDoXml(xml: string | null): { cents: number | null; motivo: string | null } {
  if (!xml) return { cents: null, motivo: "xml_ausente" };
  const bloco = /<ICMSTot>([\s\S]*?)<\/ICMSTot>/.exec(xml)?.[1];
  if (!bloco) return { cents: null, motivo: "xml_sem_ICMSTot" };
  const campos = ["vICMS", "vIPI", "vPIS", "vCOFINS"] as const;
  let soma = 0;
  for (const campo of campos) {
    const valor = new RegExp(`<${campo}>([^<]+)</${campo}>`).exec(bloco)?.[1];
    const c = centavos(valor);
    if (c === null) return { cents: null, motivo: `xml_sem_${campo}` };
    soma += c;
  }
  return { cents: soma, motivo: null };
}

interface ItemDoXml {
  numero_item: number;
  codigo: string;
  descricao: string;
  ncm: string | null;
  cfop: string | null;
  unidade: string | null;
  quantidade: number;
  valor_total_cents: number;
}

function itensDoXml(xml: string | null): { itens: ItemDoXml[]; motivo: string | null } {
  if (!xml) return { itens: [], motivo: "xml_ausente" };
  const itens: ItemDoXml[] = [];
  const re = /<det\b([^>]*)>([\s\S]*?)<\/det>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const atributos = m[1] ?? "";
    const bloco = m[2] ?? "";
    const numero = Number(/nItem="(\d+)"/.exec(atributos)?.[1] ?? itens.length + 1);
    const total = centavos(tag(bloco, "vProd"));
    itens.push({
      numero_item: numero,
      codigo: tag(bloco, "cProd") ?? "",
      descricao: tag(bloco, "xProd") ?? "",
      ncm: tag(bloco, "NCM"),
      cfop: tag(bloco, "CFOP"),
      unidade: tag(bloco, "uCom"),
      // `qCom` tem até 4 casas decimais, então é decimal, não centavos.
      quantidade: numeroDecimal(tag(bloco, "qCom")),
      valor_total_cents: total ?? 0,
    });
  }
  return itens.length > 0 ? { itens, motivo: null } : { itens: [], motivo: "xml_sem_itens" };
}

// ---------------------------------------------------------------------------
// forma comum da nota
// ---------------------------------------------------------------------------

/**
 * O `!invoices_order_id_fkey` NÃO é enfeite: sem ele o PostgREST recusa a
 * consulta inteira. Desde a 0294 existem DOIS caminhos de `invoices` para
 * `commercial_orders` — a FK direta `invoices.order_id` (pedido principal) e a
 * junção `invoice_orders` (todos os pedidos da nota, muitos-para-muitos). O
 * embed sem hint vira `PGRST201`: "more than one relationship was found for
 * 'invoices' and 'commercial_orders'", e a tool responde erro interno em vez
 * da nota. O hint fixa a FK direta, que é a que esta leitura sempre quis.
 */
const COLUNAS =
  "id, numero, serie, status, total_cents, xml, sefaz_cstat, sefaz_xmotivo, erro, protocolo, " +
  "chave_acesso, created_at, order_id, " +
  "commercial_orders!invoices_order_id_fkey(contact_id, contacts(display_name, name, phone_number))";

interface LinhaDaNota {
  id: string;
  numero: number | null;
  serie: string;
  status: string;
  total_cents: number;
  xml: string | null;
  sefaz_cstat: string | null;
  sefaz_xmotivo: string | null;
  erro: string | null;
  protocolo: string | null;
  chave_acesso: string | null;
  created_at: string;
  order_id: string | null;
  commercial_orders: {
    contact_id: string | null;
    contacts: { display_name: string | null; name: string | null; phone_number: string | null } | null;
  } | null;
}

function statusFiscal(bruto: string): "autorizada" | "cancelada" | "rejeitada" | "em_processamento" {
  if (bruto === "autorizada") return "autorizada";
  if (bruto === "cancelada") return "cancelada";
  if (bruto === "denegada" || bruto === "erro" || bruto === "rejeitada") return "rejeitada";
  return "em_processamento";
}

function notaParaResposta(linha: LinhaDaNota, fuso: string) {
  const emitida = tag(linha.xml ?? "", "dhEmi");
  const quando = emitida ?? linha.created_at;
  const impostos = impostosDoXml(linha.xml);
  const cliente = linha.commercial_orders?.contacts ?? null;
  const motivo =
    statusFiscal(linha.status) === "rejeitada"
      ? linha.sefaz_xmotivo?.trim() || linha.erro?.trim() || null
      : null;
  return {
    id: linha.id,
    numero: linha.numero,
    serie: linha.serie,
    modelo: tag(linha.xml ?? "", "mod") ?? "55",
    chave_acesso: linha.chave_acesso,
    status: statusFiscal(linha.status),
    status_origem: linha.status,
    codigo_sefaz: linha.sefaz_cstat,
    motivo_rejeicao: motivo,
    protocolo: linha.protocolo,
    total_cents: linha.total_cents,
    impostos_cents: impostos.cents,
    impostos_motivo: impostos.motivo,
    data_emissao: diaNoFuso(quando, fuso),
    emitida_em: quando,
    cliente: cliente
      ? {
          id: linha.commercial_orders?.contact_id ?? null,
          nome: rotuloDoContato(cliente),
        }
      : null,
    pedido_id: linha.order_id,
  };
}

async function fusoDaOrganizacao(supabase: McpContext["supabase"], orgId: string): Promise<string> {
  const { data } = await supabase.from("organizations").select("timezone").eq("id", orgId).maybeSingle();
  return fusoValido((data as unknown as { timezone?: string | null } | null)?.timezone ?? null);
}

function cursorDeNota(n: { created_at: string; id: string }): string {
  return Buffer.from(JSON.stringify({ t: n.created_at, id: n.id })).toString("base64url");
}

function lerCursor(cursor: string): { t: string; id: string } | null {
  try {
    const v = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as { t?: unknown; id?: unknown };
    return typeof v.t === "string" && typeof v.id === "string" ? { t: v.t, id: v.id } : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// crm_invoices — última nota, detalhe e lista na MESMA capacidade
// ---------------------------------------------------------------------------

/**
 * POR QUE UMA TOOL E NÃO TRÊS.
 *
 * Três leituras quase iguais (última, detalhe, lista) custavam três vagas no
 * teto de capacidades por agente. Medido com o catálogo de 72: "Atender e
 * responder" ia de 24 para 27, e a união com "Não perder o cliente" de 30 para
 * 33 contra um teto de 31 — o dono ligava Atendimento e não conseguia mais
 * ligar Reter. Uma capacidade com três modos custa UMA vaga: Atender fecha em
 * 25 e a união com Reter em 31, o teto exato. É também o que a razão do teto
 * pede: três leituras quase iguais de nota fiscal degradam a escolha do modelo.
 *
 * O modo é decidido pela entrada, e a descrição diz isso ao modelo:
 *   - `invoice_id` presente → detalhe (itens do XML + eventos da SEFAZ);
 *   - qualquer parâmetro de lista (`from`, `to`, `status`, `limit`, `cursor`)
 *     → lista do período com o total do intervalo;
 *   - nenhum → a última nota emitida.
 *
 * Misturar as duas famílias é erro explícito, não silêncio: entrada ambígua
 * devolve `entrada_ambigua` em vez de ignorar um dos pedidos do modelo.
 */
const entradaDaNotaShape = {
  invoice_id: z
    .string()
    .uuid()
    .optional()
    .describe("Id da nota para abrir o detalhe: itens do XML autorizado e os últimos eventos da SEFAZ."),
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .describe("Primeiro dia da lista, AAAA-MM-DD (padrão: hoje no fuso da organização)."),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .describe("Último dia da lista, AAAA-MM-DD, inclusive (padrão: o mesmo dia de from)."),
  status: z
    .enum(["autorizada", "cancelada", "rejeitada", "em_processamento"])
    .optional()
    .describe("Filtra a lista pelo status normalizado da nota."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .optional()
    .describe("Quantas notas por página, de 1 a 50 (padrão 20). Só vale para a lista."),
  cursor: z.string().max(300).optional().describe("Cursor opaco devolvido pela página anterior da lista."),
};

export const crmInvoices: McpToolDefinition<typeof entradaDaNotaShape> = {
  name: "crm_invoices",
  description:
    "Lê as notas fiscais emitidas pela organização. Com invoice_id, abre a nota com os itens do XML autorizado " +
    "e os últimos eventos da SEFAZ. Com from/to, status, limit ou cursor, lista as notas do período com o total " +
    "do intervalo e o cursor da próxima página. Sem nenhum parâmetro, devolve a última nota emitida. Traz número, " +
    "série, modelo, status, cliente, valor, impostos do XML (ICMS+IPI+PIS+COFINS) e data de emissão no fuso da " +
    "organização, com o código e o motivo da SEFAZ quando rejeitada. Não devolve XML nem certificado; não emite, " +
    "cancela nem corrige nada.",
  inputSchema: entradaDaNotaShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    const pedeDetalhe = input.invoice_id !== undefined;
    const pedeLista =
      input.from !== undefined ||
      input.to !== undefined ||
      input.status !== undefined ||
      input.limit !== undefined ||
      input.cursor !== undefined;

    if (pedeDetalhe && pedeLista) {
      throw new Error(
        "entrada_ambigua: use invoice_id para abrir uma nota OU from/to/limit/status/cursor para listar, não os dois",
      );
    }
    if (pedeDetalhe) return detalharNota(input.invoice_id!, ctx);
    if (pedeLista) return listarNotas(input, ctx);
    return ultimaNota(ctx);
  },
};

/** Modo 1 — nenhum parâmetro: a última nota emitida. */
async function ultimaNota(ctx: McpContext) {
  const fuso = await fusoDaOrganizacao(ctx.supabase, ctx.organizationId);
  const { data, error } = await ctx.supabase
    .from("invoices")
    .select(COLUNAS)
    .eq("organization_id", ctx.organizationId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(1);
  if (error) throw new Error(`ler_ultima_nota_falhou: ${error.message}`);
  const linha = ((data ?? []) as unknown as LinhaDaNota[])[0];
  if (!linha) {
    return { modo: "ultima" as const, nota: null, motivo: "sem_nota", timezone: fuso };
  }
  return { modo: "ultima" as const, nota: notaParaResposta(linha, fuso), timezone: fuso };
}

/** Modo 2 — `invoice_id`: a nota com os itens do XML e os eventos da SEFAZ. */
async function detalharNota(invoiceId: string, ctx: McpContext) {
  const fuso = await fusoDaOrganizacao(ctx.supabase, ctx.organizationId);
  const { data, error } = await ctx.supabase
    .from("invoices")
    .select(COLUNAS)
    .eq("organization_id", ctx.organizationId)
    .eq("id", invoiceId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(1);
  if (error) throw new Error(`ler_nota_falhou: ${error.message}`);
  const linha = ((data ?? []) as unknown as LinhaDaNota[])[0];
  if (!linha) {
    return { modo: "detalhe" as const, nota: null, motivo: "sem_nota", timezone: fuso };
  }

  const [{ itens, motivo }, { data: eventos, error: erroEventos }] = await Promise.all([
    Promise.resolve(itensDoXml(linha.xml)),
    ctx.supabase
      .from("fiscal_events")
      .select("tipo, status, mensagem, protocolo, created_at")
      .eq("organization_id", ctx.organizationId)
      .eq("invoice_id", linha.id)
      .order("created_at", { ascending: false })
      .limit(5),
  ]);
  if (erroEventos) throw new Error(`ler_eventos_fiscais_falhou: ${erroEventos.message}`);

  return {
    modo: "detalhe" as const,
    nota: notaParaResposta(linha, fuso),
    itens,
    itens_motivo: motivo,
    eventos: (eventos ?? []) as unknown as {
      tipo: string;
      status: string | null;
      mensagem: string | null;
      protocolo: string | null;
      created_at: string;
    }[],
    timezone: fuso,
  };
}

/** Status brutos que caem em cada status normalizado, para o filtro no banco. */
const STATUS_BRUTO: Record<string, string[]> = {
  autorizada: ["autorizada"],
  cancelada: ["cancelada"],
  rejeitada: ["denegada", "erro", "rejeitada"],
  em_processamento: ["em_emissao", "pendente", "processando"],
};

/** Modo 3 — parâmetro de lista: as notas do período, com o total do intervalo. */
async function listarNotas(
  input: { from?: string; to?: string; status?: string; limit?: number; cursor?: string },
  ctx: McpContext,
) {
  const fuso = await fusoDaOrganizacao(ctx.supabase, ctx.organizationId);
  const hoje = diaNoFuso(new Date().toISOString(), fuso);
  const from = input.from ?? hoje;
  const to = input.to ?? from;
  if (from > to) throw new Error("periodo_invalido: from é depois de to");
  const janela = extremosDoPeriodo(from, to, fuso);
  if (!janela.de || !janela.ate) throw new Error("data_invalida: use um dia existente em AAAA-MM-DD");

  const limite = input.limit ?? 20;
  const statusBrutos = input.status ? (STATUS_BRUTO[input.status] ?? []) : null;
  let paginaQuery = ctx.supabase
    .from("invoices")
    .select(COLUNAS)
    .eq("organization_id", ctx.organizationId)
    .gte("created_at", janela.de)
    .lt("created_at", janela.ate)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limite + 1);
  if (statusBrutos) paginaQuery = paginaQuery.in("status", statusBrutos);
  if (input.cursor) {
    const cursor = lerCursor(input.cursor);
    if (!cursor) throw new Error("cursor_invalido");
    paginaQuery = paginaQuery.or(`created_at.lt.${cursor.t},and(created_at.eq.${cursor.t},id.lt.${cursor.id})`);
  }

  const [{ data, error }, total] = await Promise.all([
    paginaQuery,
    somarIntervalo(ctx, janela.de, janela.ate, statusBrutos),
  ]);
  if (error) throw new Error(`listar_notas_falhou: ${error.message}`);

  const linhas = (data ?? []) as unknown as LinhaDaNota[];
  const temMais = linhas.length > limite;
  const pagina = temMais ? linhas.slice(0, limite) : linhas;
  return {
    modo: "lista" as const,
    notas: pagina.map((n) => {
      // A lista só olha o dhEmi: impostos e itens ficam no modo detalhe, e
      // varrer o XML inteiro de N linhas não se paga aqui.
      const cliente = n.commercial_orders?.contacts ?? null;
      return {
        id: n.id,
        numero: n.numero,
        serie: n.serie,
        status: statusFiscal(n.status),
        total_cents: n.total_cents,
        data_emissao: diaNoFuso(tag(n.xml ?? "", "dhEmi") ?? n.created_at, fuso),
        cliente: cliente
          ? { id: n.commercial_orders?.contact_id ?? null, nome: rotuloDoContato(cliente) }
          : null,
      };
    }),
    total_intervalo_cents: total.cents,
    qtd_intervalo: total.qtd,
    total_parcial: total.cortado,
    next_cursor: temMais && pagina.length > 0 ? cursorDeNota(pagina[pagina.length - 1]!) : null,
    janela: { from, to, timezone: fuso },
  };
}

/**
 * Soma o intervalo inteiro em páginas de 1000 (o teto de linhas do PostgREST
 * cortaria em silêncio). Se passar de 20 mil notas no período, devolve o que
 * somou e marca `total_parcial` em vez de fingir exatidão.
 */
async function somarIntervalo(
  ctx: McpContext,
  de: string,
  ate: string,
  statusBrutos: string[] | null,
): Promise<{ cents: number; qtd: number; cortado: boolean }> {
  const PAGINA = 1000;
  const MAX_PAGINAS = 20;
  let cents = 0;
  let qtd = 0;
  for (let i = 0; i < MAX_PAGINAS; i += 1) {
    let q = ctx.supabase
      .from("invoices")
      .select("total_cents")
      .eq("organization_id", ctx.organizationId)
      .gte("created_at", de)
      .lt("created_at", ate);
    if (statusBrutos) q = q.in("status", statusBrutos);
    const { data, error } = await q.range(i * PAGINA, i * PAGINA + PAGINA - 1);
    if (error) throw new Error(`somar_notas_falhou: ${error.message}`);
    const linhas = (data ?? []) as unknown as { total_cents: number }[];
    for (const l of linhas) {
      cents += l.total_cents ?? 0;
      qtd += 1;
    }
    if (linhas.length < PAGINA) return { cents, qtd, cortado: false };
  }
  return { cents, qtd, cortado: true };
}
