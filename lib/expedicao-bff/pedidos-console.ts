/**
 * Pedidos comercial do Nexus para o console (Fase 1 — somente leitura).
 *
 * Fonte de verdade: `commercial_orders`, `commercial_order_items` e `contacts`.
 * O tenant vem SÓ da sessão de console (`organizationId`); toda query é
 * filtrada por ele mesmo usando o client administrativo. As regras de leitura
 * são as da tela atual (`app/app/pedidos/page.tsx`): filtros de status/origem/
 * vendedor, cidade/UF/sem cidade pelos contatos da organização, período em
 * `created_at` pela janela do dia no fuso da organização (`organizations.timezone`,
 * default `America/Sao_Paulo`) e ordem `numero` desc. O fuso resolvido volta em
 * `data.fuso_horario` na lista.
 * O teto de leitura é 200 linhas (o total real vem do `count: "exact"`), e a
 * resposta só expõe as colunas dos schemas canônicos + os campos resolvidos
 * (nome do contato, emitente, vendedor e os totais gravados do pedido).
 */
import type { NextRequest, NextResponse } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { extremosDoPeriodo, janelaDoDia } from "@/lib/comercial/janela-do-dia";
import { cidadeEUfDoContato, enderecoEmLinha } from "@/lib/contacts/endereco-em-linha";
import { nomeDeExibicao } from "@/lib/contacts/nome-de-exibicao";
import { SEM_NOME } from "@/lib/contacts/rotulo-do-contato";
import {
  COLUNAS_DO_ITEM,
  COLUNAS_DO_PEDIDO,
  ORIGENS_DO_PEDIDO,
  STATUS_DO_PEDIDO,
  type ItemDoPedido,
  type OrigemDoPedido,
  type StatusDoPedido,
} from "@/lib/schemas/pedidos";
import { createAdminClient } from "@/lib/supabase/admin";
import { FUSO_PADRAO, fusoOuPadrao } from "@/lib/tempo/fusos";
import { nomesDosAtendentes } from "@/lib/users/nome-do-atendente";

export const PEDIDOS_CONSOLE_QUERY_KEYS = [
  "status",
  "origem",
  "vendedor",
  "cidade",
  "uf",
  "sem_cidade",
  "de",
  "ate",
  "pagina",
  "por_pagina",
] as const;

export const PEDIDOS_CONSOLE_HEADERS: Readonly<Record<string, string>> = {
  "Cache-Control": "no-store, private",
  Pragma: "no-cache",
  "X-Content-Type-Options": "nosniff",
};

export const TETO_LEITURA_PEDIDOS_CONSOLE = 200;
export const POR_PAGINA_PADRAO = 50;
export const POR_PAGINA_MAX = 100;
export const PAGINA_PADRAO = 1;
export const CIDADE_MAX = 120;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATA_RE = /^\d{4}-\d{2}-\d{2}$/;
const INTEIRO_RE = /^[1-9][0-9]*$/;
const CONTROLE_RE = /[\u0000-\u001f\u007f]/;
const UF_RE = /^[A-Z]{2}$/;
const CONTATO_INEXISTENTE = "00000000-0000-0000-0000-000000000000";

const CAMPOS_DO_PEDIDO = COLUNAS_DO_PEDIDO.split(",").map((campo) => campo.trim());
const CAMPOS_DO_ITEM = COLUNAS_DO_ITEM.split(",").map((campo) => campo.trim());

type ClienteBanco = ReturnType<typeof createAdminClient>;

export class LeituraPedidosConsoleError extends Error {
  constructor() {
    super("leituras de pedidos indisponivel");
    this.name = "LeituraPedidosConsoleError";
  }
}

export interface FiltrosPedidosConsole {
  status: StatusDoPedido | null;
  origem: OrigemDoPedido | null;
  vendedor: string | null;
  cidade: string | null;
  uf: string | null;
  semCidade: boolean;
  de: string | null;
  ate: string | null;
  pagina: number;
  porPagina: number;
}

export interface VendedorConsole {
  id: string;
  nome: string;
}

export interface ContatoDoPedidoConsole {
  id: string;
  nome: string;
  documento: string | null;
  fone: string | null;
  email: string | null;
  cidade: string | null;
  uf: string | null;
  endereco: string | null;
}

export interface TotaisDoPedidoConsole {
  itens: number;
  subtotal_cents: number;
  desconto_cents: number;
  frete_cents: number;
  total_cents: number;
}

export interface ListaPedidosConsole {
  pedidos: Array<Record<string, unknown>>;
  total: number;
  pagina: number;
  por_pagina: number;
  limite: number;
  /** Fuso IANA da organização usado nas janelas de `de`/`ate` (default America/Sao_Paulo). */
  fuso_horario: string;
  vendedores: VendedorConsole[];
  opcoes: { status: string[]; origens: string[] };
}

export interface DetalhePedidoConsole {
  pedido: Record<string, unknown>;
  itens: ItemDoPedido[];
  contato: ContatoDoPedidoConsole | null;
  totais: TotaisDoPedidoConsole;
}

export type LeituraFiltrosPedidos =
  | { ok: true; filtros: FiltrosPedidosConsole }
  | { ok: false; response: NextResponse };

function textoOuNulo(valor: unknown): string | null {
  return typeof valor === "string" ? valor : null;
}

function numero(valor: unknown): number {
  if (typeof valor === "number" && Number.isFinite(valor)) return valor;
  if (typeof valor === "string" && valor.trim() !== "") {
    const n = Number(valor);
    if (Number.isFinite(n)) return n;
  }
  return 0;
}

function normalizarLinha(
  row: Record<string, unknown>,
  campos: readonly string[],
): Record<string, unknown> {
  const saida: Record<string, unknown> = {};
  for (const campo of campos) {
    if (campo in row) saida[campo] = row[campo];
  }
  return saida;
}

/**
 * Nome exibido do cliente: contato vinculado (fantasia → display_name → name)
 * e, se o contato não tem nome utilizável, fallback no snapshot
 * `cliente_nome` do pedido (contrato CTO l.40).
 */
function comNomeDoClienteConsole<
  T extends { contact_id?: string | null; cliente_nome: string },
>(
  linhas: readonly T[],
  contatosPorId: ReadonlyMap<
    string,
    { fantasia: string | null; display_name: string | null; name: string | null }
  >,
): T[] {
  return linhas.map((linha) => {
    const contato = linha.contact_id ? contatosPorId.get(linha.contact_id) : undefined;
    if (!contato) return linha;
    const nome = nomeDeExibicao(contato);
    if (nome === SEM_NOME && linha.cliente_nome.trim() !== "") {
      return { ...linha, cliente_nome: linha.cliente_nome };
    }
    return { ...linha, cliente_nome: nome };
  });
}

interface LinhaComNomesDoPedido {
  created_by: string | null;
  vendedor_user_id: string | null;
  vendedor_nome?: string | null;
}

/**
 * Anexa `emitente_nome` (mesma regra de `comNomeDoEmitente`) e resolve
 * `vendedor_nome` pelo usuário de `vendedor_user_id` na MESMA leitura de
 * nomes. Para pedido importado sem usuário no CRM (Mercos), o nome bruto da
 * coluna `vendedor_nome` é preservado; sem nome resolvido, fica o da coluna.
 */
function comNomesDoPedido<T extends LinhaComNomesDoPedido>(
  linhas: T[],
  nomes: Map<string, string | null>,
): Array<T & { emitente_nome: string | null; vendedor_nome: string | null }> {
  const nomeDe = (id: string | null): string | null => (id ? (nomes.get(id) ?? null) : null);
  return linhas.map((linha) => {
    const nomeDaColuna = linha.vendedor_nome?.trim() || null;
    const nomeDoVendedor = nomeDe(linha.vendedor_user_id);
    const nomeDoCriador = nomeDe(linha.created_by);
    return {
      ...linha,
      vendedor_nome: nomeDoVendedor ?? nomeDaColuna,
      emitente_nome: nomeDoCriador ?? nomeDoVendedor ?? nomeDaColuna,
    };
  });
}

/** Chaves presentes na query, para o guard de console não recusar antes do parser estrito. */
export function chavesDeQueryPedidos(req: NextRequest): string[] {
  // `requestTentaTenant` compara as chaves em minúsculas; passar a lista
  // normalizada deixa o parser estrito responder 422 para chaves com caixa
  // errada/desconhecidas em vez de o guard responder 400.
  return [...new Set([...req.nextUrl.searchParams.keys()].map((chave) => chave.toLowerCase()))];
}

export function comHeadersPedidosConsole(response: NextResponse): NextResponse {
  for (const [chave, valor] of Object.entries(PEDIDOS_CONSOLE_HEADERS)) {
    response.headers.set(chave, valor);
  }
  return response;
}

export function respostaValidacaoPedidos(requestId: string): NextResponse {
  return fail("validacao", "Parâmetros inválidos.", 422, {
    requestId,
    headers: { ...PEDIDOS_CONSOLE_HEADERS },
  });
}

export function respostaNaoEncontradoPedidos(requestId: string): NextResponse {
  return fail("not_found", "Pedido não encontrado.", 404, {
    requestId,
    headers: { ...PEDIDOS_CONSOLE_HEADERS },
  });
}

export function respostaErroInternoPedidos(requestId: string): NextResponse {
  return fail("internal_error", "Não foi possível carregar os pedidos.", 500, {
    requestId,
    headers: { ...PEDIDOS_CONSOLE_HEADERS },
  });
}

/**
 * Query estrita: allowlist case-sensitive, sem repetição e sem eco do valor.
 * Chave desconhecida ou de tenant, valor fora do contrato ou data inexistente
 * → 422 `validacao`.
 */
export function lerFiltrosPedidosConsole(
  req: NextRequest,
  requestId: string,
): LeituraFiltrosPedidos {
  const params = req.nextUrl.searchParams;
  const permitidas = new Set<string>(PEDIDOS_CONSOLE_QUERY_KEYS);
  const valores = new Map<string, string>();
  for (const chave of params.keys()) {
    if (!permitidas.has(chave)) return { ok: false, response: respostaValidacaoPedidos(requestId) };
    if (params.getAll(chave).length > 1) {
      return { ok: false, response: respostaValidacaoPedidos(requestId) };
    }
    valores.set(chave, params.get(chave) ?? "");
  }

  const invalido = (): LeituraFiltrosPedidos => ({
    ok: false,
    response: respostaValidacaoPedidos(requestId),
  });

  let status: StatusDoPedido | null = null;
  if (valores.has("status")) {
    const valor = valores.get("status") ?? "";
    if (!(STATUS_DO_PEDIDO as readonly string[]).includes(valor)) return invalido();
    status = valor as StatusDoPedido;
  }

  let origem: OrigemDoPedido | null = null;
  if (valores.has("origem")) {
    const valor = valores.get("origem") ?? "";
    if (!(ORIGENS_DO_PEDIDO as readonly string[]).includes(valor)) return invalido();
    origem = valor as OrigemDoPedido;
  }

  let vendedor: string | null = null;
  if (valores.has("vendedor")) {
    const valor = valores.get("vendedor") ?? "";
    if (!UUID_RE.test(valor)) return invalido();
    vendedor = valor;
  }

  let cidade: string | null = null;
  if (valores.has("cidade")) {
    const valor = (valores.get("cidade") ?? "").trim();
    if (valor === "" || valor.length > CIDADE_MAX || CONTROLE_RE.test(valor)) return invalido();
    cidade = valor;
  }

  let uf: string | null = null;
  if (valores.has("uf")) {
    const valor = valores.get("uf") ?? "";
    if (!UF_RE.test(valor)) return invalido();
    uf = valor;
  }

  let semCidade = false;
  if (valores.has("sem_cidade")) {
    if (valores.get("sem_cidade") !== "1") return invalido();
    semCidade = true;
  }

  let de: string | null = null;
  if (valores.has("de")) {
    const valor = valores.get("de") ?? "";
    if (!DATA_RE.test(valor) || janelaDoDia(valor, FUSO_PADRAO) === null) return invalido();
    de = valor;
  }

  let ate: string | null = null;
  if (valores.has("ate")) {
    const valor = valores.get("ate") ?? "";
    if (!DATA_RE.test(valor) || janelaDoDia(valor, FUSO_PADRAO) === null) return invalido();
    ate = valor;
  }

  let pagina = PAGINA_PADRAO;
  if (valores.has("pagina")) {
    const valor = valores.get("pagina") ?? "";
    if (!INTEIRO_RE.test(valor)) return invalido();
    const n = Number(valor);
    if (!Number.isSafeInteger(n) || n < 1) return invalido();
    pagina = n;
  }

  let porPagina = POR_PAGINA_PADRAO;
  if (valores.has("por_pagina")) {
    const valor = valores.get("por_pagina") ?? "";
    if (!INTEIRO_RE.test(valor)) return invalido();
    const n = Number(valor);
    if (!Number.isSafeInteger(n) || n < 1 || n > POR_PAGINA_MAX) return invalido();
    porPagina = n;
  }

  // Decisão CTO (contrato cto-pedidos-console-fase1): `uf` vale sozinho ou
  // com `cidade`; `sem_cidade=1` é o balde "sem cidade" e não se combina com
  // cidade nem com uf (combinação contraditória → 422 `validacao`).
  if (semCidade && (cidade !== null || uf !== null)) return invalido();

  return {
    ok: true,
    filtros: { status, origem, vendedor, cidade, uf, semCidade, de, ate, pagina, porPagina },
  };
}

interface CondicaoDeContato {
  tipo: "sem" | "cidade";
  ids: string[];
}

async function resolverCondicaoDeContato(
  admin: ClienteBanco,
  organizationId: string,
  filtros: FiltrosPedidosConsole,
): Promise<CondicaoDeContato | null> {
  if (filtros.semCidade) {
    const { data, error } = await admin
      .from("contacts")
      .select("id")
      .eq("organization_id", organizationId)
      .or("cidade.is.null,cidade.eq.");
    if (error) throw new LeituraPedidosConsoleError();
    const ids = ((data ?? []) as Array<{ id?: unknown }>)
      .map((contato) => contato.id)
      .filter((id): id is string => typeof id === "string" && id.length > 0);
    return { tipo: "sem", ids };
  }
  if (filtros.cidade || filtros.uf) {
    let query = admin
      .from("contacts")
      .select("id")
      .eq("organization_id", organizationId);
    if (filtros.cidade) query = query.eq("cidade", filtros.cidade);
    if (filtros.uf) query = query.eq("uf", filtros.uf);
    const { data, error } = await query;
    if (error) throw new LeituraPedidosConsoleError();
    const ids = ((data ?? []) as Array<{ id?: unknown }>)
      .map((contato) => contato.id)
      .filter((id): id is string => typeof id === "string" && id.length > 0);
    return { tipo: "cidade", ids };
  }
  return null;
}

function aplicarCondicaoDeContato<T extends {
  or: (filtro: string) => T;
  is: (coluna: string, valor: null) => T;
  in: (coluna: string, valores: string[]) => T;
  eq: (coluna: string, valor: string) => T;
}>(query: T, condicao: CondicaoDeContato | null): T {
  if (!condicao) return query;
  if (condicao.tipo === "sem") {
    if (condicao.ids.length > 0) {
      return query.or(`contact_id.is.null,contact_id.in.(${condicao.ids.join(",")})`);
    }
    return query.is("contact_id", null);
  }
  if (condicao.ids.length === 0) return query.eq("contact_id", CONTATO_INEXISTENTE);
  return query.in("contact_id", condicao.ids);
}

/**
 * Fuso da organização da sessão (`organizations.timezone`), a fonte oficial do
 * repo (a mesma dos avisos de carga e do MCP). Ausente, vazio ou inválido cai
 * em `America/Sao_Paulo`; falha de leitura também — o fuso é um refinamento da
 * janela, não motivo para derrubar a lista.
 */
async function fusoDaOrganizacao(admin: ClienteBanco, organizationId: string): Promise<string> {
  try {
    const { data, error } = await admin
      .from("organizations")
      .select("timezone")
      .eq("id", organizationId)
      .maybeSingle();
    if (error) return FUSO_PADRAO;
    return fusoOuPadrao((data as { timezone?: unknown } | null)?.timezone);
  } catch {
    return FUSO_PADRAO;
  }
}

export async function listarPedidosConsole(input: {
  organizationId: string;
  filtros: FiltrosPedidosConsole;
  admin?: ClienteBanco;
}): Promise<ListaPedidosConsole> {
  const admin = input.admin ?? createAdminClient();
  const { organizationId, filtros } = input;
  const fuso = await fusoDaOrganizacao(admin, organizationId);
  const condicaoContato = await resolverCondicaoDeContato(admin, organizationId, filtros);
  const periodo = extremosDoPeriodo(filtros.de ?? undefined, filtros.ate ?? undefined, fuso);

  let query = admin
    .from("commercial_orders")
    .select(COLUNAS_DO_PEDIDO, { count: "exact" })
    .eq("organization_id", organizationId);
  if (filtros.status) query = query.eq("status", filtros.status);
  if (filtros.origem) query = query.eq("origem", filtros.origem);
  if (filtros.vendedor) query = query.eq("vendedor_user_id", filtros.vendedor);
  if (periodo.de) query = query.gte("created_at", periodo.de);
  if (periodo.ate) query = query.lt("created_at", periodo.ate);
  query = aplicarCondicaoDeContato(query, condicaoContato);

  const inicio = (filtros.pagina - 1) * filtros.porPagina;
  const alemDoTeto = inicio >= TETO_LEITURA_PEDIDOS_CONSOLE;
  const deRange = alemDoTeto ? TETO_LEITURA_PEDIDOS_CONSOLE - 1 : inicio;
  const ateRange = alemDoTeto
    ? TETO_LEITURA_PEDIDOS_CONSOLE - 1
    : Math.min(inicio + filtros.porPagina - 1, TETO_LEITURA_PEDIDOS_CONSOLE - 1);

  const { data, error, count } = await query
    .order("numero", { ascending: false })
    .range(deRange, ateRange);
  if (error) throw new LeituraPedidosConsoleError();

  const linhas = alemDoTeto ? [] : ((data ?? []) as unknown as Array<Record<string, unknown>>);
  const pedidosBase = linhas.map((row) => {
    const base = normalizarLinha(row, CAMPOS_DO_PEDIDO);
    if (typeof base.cliente_nome !== "string") base.cliente_nome = "";
    return base as Record<string, unknown> & {
      contact_id?: string | null;
      cliente_nome: string;
      created_by: string | null;
      vendedor_user_id: string | null;
      vendedor_nome?: string | null;
    };
  });

  const idsContatos = [
    ...new Set(
      pedidosBase
        .map((pedido) => pedido.contact_id)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  ];
  const contatosPorId = new Map<
    string,
    { fantasia: string | null; display_name: string | null; name: string | null }
  >();
  if (idsContatos.length > 0) {
    const { data: contatos, error: erroContatos } = await admin
      .from("contacts")
      .select("id, fantasia, display_name, name")
      .eq("organization_id", organizationId)
      .in("id", idsContatos);
    if (erroContatos) throw new LeituraPedidosConsoleError();
    for (const contato of (contatos ?? []) as Array<Record<string, unknown>>) {
      if (typeof contato.id !== "string") continue;
      contatosPorId.set(contato.id, {
        fantasia: textoOuNulo(contato.fantasia),
        display_name: textoOuNulo(contato.display_name),
        name: textoOuNulo(contato.name),
      });
    }
  }
  const pedidosComNome = comNomeDoClienteConsole(pedidosBase, contatosPorId);

  const { data: membros, error: erroMembros } = await admin
    .from("user_organizations")
    .select("user_id")
    .eq("organization_id", organizationId)
    .eq("vende", true)
    .is("revoked_at", null)
    .neq("role", "viewer")
    .order("user_id", { ascending: true })
    .limit(50);
  if (erroMembros) throw new LeituraPedidosConsoleError();
  const idsVendedores = [
    ...new Set(
      ((membros ?? []) as Array<{ user_id?: unknown }>)
        .map((membro) => membro.user_id)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  ];
  const nomes = await nomesDosAtendentes([
    ...idsVendedores,
    ...pedidosComNome.flatMap((pedido) => [pedido.created_by, pedido.vendedor_user_id ?? null]),
  ]);
  const vendedores: VendedorConsole[] = idsVendedores.map((id) => ({
    id,
    nome: nomes.get(id) ?? "",
  }));
  const pedidos = comNomesDoPedido(pedidosComNome, nomes);

  return {
    pedidos: pedidos as unknown as Array<Record<string, unknown>>,
    total: typeof count === "number" ? count : 0,
    pagina: filtros.pagina,
    por_pagina: filtros.porPagina,
    limite: TETO_LEITURA_PEDIDOS_CONSOLE,
    fuso_horario: fuso,
    vendedores,
    opcoes: { status: [...STATUS_DO_PEDIDO], origens: [...ORIGENS_DO_PEDIDO] },
  };
}

export async function buscarPedidoConsole(input: {
  organizationId: string;
  id: string;
  admin?: ClienteBanco;
}): Promise<DetalhePedidoConsole | null> {
  const admin = input.admin ?? createAdminClient();
  const { organizationId, id } = input;
  if (!UUID_RE.test(id)) return null;

  const { data: pedidoData, error: erroPedido } = await admin
    .from("commercial_orders")
    .select(COLUNAS_DO_PEDIDO)
    .eq("id", id)
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (erroPedido) throw new LeituraPedidosConsoleError();
  if (!pedidoData) return null;

  const row = pedidoData as unknown as Record<string, unknown>;
  const { data: itensData, error: erroItens } = await admin
    .from("commercial_order_items")
    .select(COLUNAS_DO_ITEM)
    .eq("order_id", id)
    .eq("organization_id", organizationId)
    .order("posicao", { ascending: true });
  if (erroItens) throw new LeituraPedidosConsoleError();

  const itens = ((itensData ?? []) as unknown as Array<Record<string, unknown>>).map(
    (item) => normalizarLinha(item, CAMPOS_DO_ITEM) as unknown as ItemDoPedido,
  );

  let contato: ContatoDoPedidoConsole | null = null;
  let contatoBruto: Record<string, unknown> | null = null;
  const contactId = typeof row.contact_id === "string" ? row.contact_id : null;
  if (contactId) {
    const { data: contatoData, error: erroContato } = await admin
      .from("contacts")
      .select(
        "id, fantasia, display_name, name, phone_number, email, cnpj, source_metadata, logradouro, numero_end, complemento, bairro, cidade, uf, cep",
      )
      .eq("id", contactId)
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (erroContato) throw new LeituraPedidosConsoleError();
    if (contatoData) contatoBruto = contatoData as unknown as Record<string, unknown>;
  }

  const pedidoBase = normalizarLinha(row, CAMPOS_DO_PEDIDO);
  if (contatoBruto) {
    const nomeDoContato = nomeDeExibicao({
      fantasia: textoOuNulo(contatoBruto.fantasia),
      display_name: textoOuNulo(contatoBruto.display_name),
      name: textoOuNulo(contatoBruto.name),
    });
    const snapshot = typeof pedidoBase.cliente_nome === "string" ? pedidoBase.cliente_nome.trim() : "";
    // Contato vinculado sem nome utilizável (placeholders/SEM_NOME) cai no
    // snapshot do pedido, coerente com o contrato (l.40).
    const nome = nomeDoContato === SEM_NOME && snapshot !== "" ? snapshot : nomeDoContato;
    pedidoBase.cliente_nome = nome;
    const cidadeUf = cidadeEUfDoContato({
      cidade: textoOuNulo(contatoBruto.cidade),
      uf: textoOuNulo(contatoBruto.uf),
      source_metadata: contatoBruto.source_metadata,
    });
    const endereco = enderecoEmLinha({
      logradouro: textoOuNulo(contatoBruto.logradouro),
      numero_end: textoOuNulo(contatoBruto.numero_end),
      complemento: textoOuNulo(contatoBruto.complemento),
      bairro: textoOuNulo(contatoBruto.bairro),
      cidade: textoOuNulo(contatoBruto.cidade),
      uf: textoOuNulo(contatoBruto.uf),
      cep: textoOuNulo(contatoBruto.cep),
    });
    contato = {
      id: typeof contatoBruto.id === "string" ? contatoBruto.id : (contactId ?? ""),
      nome,
      documento: textoOuNulo(contatoBruto.cnpj),
      fone: textoOuNulo(contatoBruto.phone_number),
      email: textoOuNulo(contatoBruto.email),
      cidade: cidadeUf.cidade || null,
      uf: cidadeUf.uf || null,
      endereco: endereco || null,
    };
  }

  const pedidoComNome = pedidoBase as Record<string, unknown> & {
    contact_id?: string | null;
    cliente_nome: string;
    created_by: string | null;
    vendedor_user_id: string | null;
    vendedor_nome?: string | null;
  };
  if (typeof pedidoComNome.cliente_nome !== "string") pedidoComNome.cliente_nome = "";
  const nomes = await nomesDosAtendentes([
    pedidoComNome.created_by,
    pedidoComNome.vendedor_user_id,
  ]);
  const [pedido] = comNomesDoPedido([pedidoComNome], nomes);

  // `subtotal_cents` é o campo GRAVADO do pedido (o mesmo que o legado exibe na
  // lista/impressão e que criar-pedido/patch-itens mantêm como soma dos itens);
  // não recalcular aqui evita divergir de pedido legado inconsistente.
  const totais: TotaisDoPedidoConsole = {
    itens: itens.length,
    subtotal_cents: numero(row.subtotal_cents),
    desconto_cents: numero(row.desconto_cents),
    frete_cents: numero(row.frete_cents),
    total_cents: numero(row.total_cents),
  };

  return {
    pedido: pedido as unknown as Record<string, unknown>,
    itens,
    contato,
    totais,
  };
}
