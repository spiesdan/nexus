/**
 * Operações do BFF de console (`/api/v1/expedicao/**`, G2 P2+) sobre a zona
 * AGPL, gate de publicação e outbox idempotente.
 *
 * - Pedidos (listar/ler/criar/alterar/excluir) usam o cliente de zona já
 *   validado (`cliente-zona`) com token curto Fleetbase emitido SÓ no servidor
 *   para a sessão efêmera do console (sem persistir token nem sessão);
 * - O token vem da troca SSO interna da zona (`/int/v1/expedicao/sso/exchange`)
 *   assinada pela chave do Nexus; indisponível/negado → 503/403 fail-closed;
 * - Publicação/despacho do console: o gate C-08 é avaliado no próprio BFF
 *   (complemento externo fica fechado se não configurado) e a decisão é gravada
 *   de forma idempotente em `expedicao_outbox` por `(organization_id,
 *   Idempotency-Key)` — replay devolve exatamente a mesma resposta, sem novo
 *   efeito. Nada é publicado quando há pendência (422) ou conflito de versão
 *   (409). A resposta nunca inclui token/segredo.
 */
import { randomUUID } from "node:crypto";

import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";

import {
  ClienteZonaIndisponivelError,
  ClienteZonaRespostaInvalidaError,
  carregarConexaoOrg,
  criarClienteZona,
  origemDaConexao,
  type TransporteZona,
} from "./cliente-zona";
import type { PendenciaPublicacao } from "./gate-publicacao";
import { PedidoIndisponivelError, sanitizarDadosExpedicao } from "./pedidos";
import type { SessaoSsoValidada } from "./sessao";
import {
  obterTokenFleetbase,
  TokenFleetbaseIndisponivelError,
  TokenFleetbaseNaoAutorizadoError,
} from "./token-fleetbase";

export class ZonaNegadaError extends Error {
  constructor() {
    super("Recurso não encontrado.");
    this.name = "ZonaNegadaError";
  }
}

export interface OpcoesZonaConsole {
  transporte?: TransporteZona;
  resolverDns?: (host: string) => Promise<string[]>;
}

async function clienteComToken(sessao: SessaoSsoValidada, opts: OpcoesZonaConsole = {}) {
  const token = await obterTokenFleetbase(sessao, {
    transporte: opts.transporte,
    resolverDns: opts.resolverDns,
  });
  const conexao = await carregarConexaoOrg(sessao.organizationId, sessao.companyUuid);
  const origem = origemDaConexao(conexao);
  const cliente = await criarClienteZona({
    origem,
    transporte: opts.transporte,
    resolverDns: opts.resolverDns,
  });
  return { cliente, token: token.token };
}

function erroZonaParaConsole(erro: unknown): never {
  if (erro instanceof ZonaNegadaError) throw erro;
  if (erro instanceof TokenFleetbaseNaoAutorizadoError) throw erro;
  if (
    erro instanceof TokenFleetbaseIndisponivelError ||
    erro instanceof ClienteZonaIndisponivelError ||
    erro instanceof ClienteZonaRespostaInvalidaError ||
    erro instanceof PedidoIndisponivelError
  ) {
    throw new PedidoIndisponivelError();
  }
  throw new PedidoIndisponivelError();
}

function extrairLista(json: unknown): Record<string, unknown>[] {
  if (Array.isArray(json)) return json.filter((x): x is Record<string, unknown> => !!x && typeof x === "object");
  if (json && typeof json === "object") {
    const obj = json as Record<string, unknown>;
    for (const chave of ["data", "orders", "results", "items"]) {
      const valor = obj[chave];
      if (Array.isArray(valor)) {
        return valor.filter((x): x is Record<string, unknown> => !!x && typeof x === "object");
      }
      if (valor && typeof valor === "object") {
        const interna = extrairLista(valor);
        if (interna.length > 0) return interna;
      }
    }
  }
  return [];
}

function numeroDoPedido(pedido: Record<string, unknown>): string | null {
  const direto = pedido.numero ?? pedido.internal_id ?? pedido.internalId;
  if (typeof direto === "string" && direto.length > 0) return direto;
  const meta = pedido.meta;
  if (meta && typeof meta === "object") {
    const n = (meta as Record<string, unknown>).numero;
    if (typeof n === "string" && n.length > 0) return n;
  }
  return null;
}

function normalizarPedido(pedido: Record<string, unknown>): Record<string, unknown> {
  const limpo = sanitizarDadosExpedicao(pedido) as Record<string, unknown>;
  const numero = numeroDoPedido(limpo);
  return numero && limpo.numero === undefined ? { ...limpo, numero } : limpo;
}

function idDoPedidoCriado(json: unknown): string | null {
  if (!json || typeof json !== "object") return null;
  const obj = json as Record<string, unknown>;
  const candidatos: unknown[] = [
    obj.id,
    obj.public_id,
    (obj.order as Record<string, unknown> | undefined)?.id,
    (obj.order as Record<string, unknown> | undefined)?.public_id,
    (obj.data as Record<string, unknown> | undefined)?.id,
  ];
  for (const c of candidatos) {
    if (typeof c === "string" && c.length > 0) return c;
  }
  return null;
}

export async function listarPedidosConsole(input: {
  sessao: SessaoSsoValidada;
  busca?: string;
  limite?: number;
  opts?: OpcoesZonaConsole;
}): Promise<Record<string, unknown>[]> {
  const { sessao } = input;
  try {
    const { cliente, token } = await clienteComToken(sessao, input.opts ?? {});
    const resp = await cliente.requisitar({
      method: "GET",
      caminho: "/v1/orders",
      headers: { authorization: `Bearer ${token}` },
    });
    if (resp.status === 401 || resp.status === 403) throw new ZonaNegadaError();
    if (resp.status !== 200) throw new PedidoIndisponivelError();
    const lista = extrairLista(resp.json).map(normalizarPedido);
    const termo = (input.busca ?? "").trim().toLowerCase();
    const filtrada = termo
      ? lista.filter((p) => {
          const campos = [p.numero, p.id, p.internal_id, p.cliente, p.status, p.notes];
          if (p.meta && typeof p.meta === "object") {
            const meta = p.meta as Record<string, unknown>;
            campos.push(meta.numero, meta.cliente);
          }
          return campos.some((v) => typeof v === "string" && v.toLowerCase().includes(termo));
        })
      : lista;
    const limite = Math.min(Math.max(input.limite ?? 50, 1), 100);
    return filtrada.slice(0, limite);
  } catch (erro) {
    erroZonaParaConsole(erro);
  }
}

export interface EntradaPedidoZona {
  numero: string;
  cliente?: string;
  waypoints?: number;
  drivers?: string[];
  notes?: string;
}

/**
 * Pontos sintéticos fixos (sem PII, sem endereço real) usados como
 * `pickup`/`dropoff` na criação de pedido pela zona. O `CreateOrderRequest`
 * do Fleet-Ops exige `pickup`+`dropoff` (ou `waypoints` array min:2) em
 * `POST /v1/orders`; enviar coordenadas fornecidas (não-zero) junto com o
 * `street1` evita a geocodificação externa do `Place::createFromMixed`.
 * Coordenadas claramente artificiais (±89.9/±179.9), nunca 0/0 (que o
 * `Place::createFromMixed` pode tratar como ausente e geocodificar) nem
 * coordenadas de lugar real.
 */
const ORIGEM_SINTETICA_ZONA = {
  name: "Origem sintética G2",
  street1: "Endereço sintético G2 (origem)",
  city: "Cidade Sintética",
  province: "DF",
  postal_code: "00000-000",
  country: "BR",
  latitude: 89.9,
  longitude: 179.9,
} as const;

const DESTINO_SINTETICO_ZONA = {
  name: "Destino sintético G2",
  street1: "Endereço sintético G2 (destino)",
  city: "Cidade Sintética",
  province: "DF",
  postal_code: "00000-000",
  country: "BR",
  latitude: -89.9,
  longitude: -179.9,
} as const;

/**
 * Monta o corpo de `POST /v1/orders` da zona conforme o `CreateOrderRequest`
 * real (Fleet-Ops): `internal_id` + `notes` + `pickup`/`dropoff` estruturados
 * + `meta`. Não envia `type` (a zona resolve o config transport default da
 * company; `"fleetops"` não é um identifier de OrderConfig) nem tenant
 * (`company_uuid`/`organization_id` vêm só da sessão/credencial na zona).
 */
export function montarCorpoPedidoZona(input: EntradaPedidoZona): Record<string, unknown> {
  return {
    internal_id: input.numero,
    notes: input.notes ?? "Pedido criado pelo console Nexus",
    pickup: { ...ORIGEM_SINTETICA_ZONA },
    dropoff: { ...DESTINO_SINTETICO_ZONA },
    meta: {
      numero: input.numero,
      cliente: input.cliente ?? null,
      waypoints: input.waypoints ?? null,
      drivers: input.drivers ?? [],
      synthetic: true,
      origem: "console-nexus",
    },
  };
}

export async function criarPedidoConsole(input: {
  sessao: SessaoSsoValidada;
  numero: string;
  cliente?: string;
  waypoints?: number;
  drivers?: string[];
  notes?: string;
  idempotencyKey: string;
  requestId: string;
  opts?: OpcoesZonaConsole;
}): Promise<{ id: string; numero: string }> {
  const { sessao, idempotencyKey } = input;
  try {
    const { cliente, token } = await clienteComToken(sessao, input.opts ?? {});
    const corpoZona = montarCorpoPedidoZona({
      numero: input.numero,
      cliente: input.cliente,
      waypoints: input.waypoints,
      drivers: input.drivers,
      notes: input.notes,
    });
    const resp = await cliente.requisitar({
      method: "POST",
      caminho: "/v1/orders",
      headers: {
        authorization: `Bearer ${token}`,
        "idempotency-key": idempotencyKey,
      },
      body: corpoZona,
    });
    if (resp.status === 401 || resp.status === 403) throw new TokenFleetbaseNaoAutorizadoError();
    if (resp.status === 409) throw new ConflitoZonaError();
    if (resp.status === 400 || resp.status === 422) throw new ValidacaoZonaError();
    if (resp.status < 200 || resp.status >= 300) throw new PedidoIndisponivelError();
    const id = idDoPedidoCriado(resp.json);
    if (!id) throw new PedidoIndisponivelError();
    await audit({
      action: "expedicao.console_ordem_criada",
      actorUserId: sessao.userId,
      organizationId: sessao.organizationId,
      resourceType: "order",
      resourceId: id,
      requestId: input.requestId,
      metadata: {
        rota: "/api/v1/expedicao/orders",
        recurso: `order:${id}`,
        company_uuid: sessao.companyUuid,
        resultado: "ok",
      },
    });
    return { id, numero: input.numero };
  } catch (erro) {
    if (erro instanceof ValidacaoZonaError || erro instanceof ConflitoZonaError) throw erro;
    erroZonaParaConsole(erro);
  }
}

export class ConflitoZonaError extends Error {
  constructor() {
    super("Conflito de estado.");
    this.name = "ConflitoZonaError";
  }
}

export class ValidacaoZonaError extends Error {
  constructor() {
    super("Requisição inválida.");
    this.name = "ValidacaoZonaError";
  }
}

export async function atualizarPedidoConsole(input: {
  sessao: SessaoSsoValidada;
  orderId: string;
  metodo: "PUT" | "PATCH";
  corpo: Record<string, unknown>;
  requestId: string;
  opts?: OpcoesZonaConsole;
}): Promise<Record<string, unknown>> {
  const { sessao, orderId } = input;
  try {
    const { cliente, token } = await clienteComToken(sessao, input.opts ?? {});
    const resp = await cliente.requisitar({
      method: input.metodo,
      caminho: `/v1/orders/${encodeURIComponent(orderId)}`,
      headers: { authorization: `Bearer ${token}` },
      body: input.corpo,
    });
    if (resp.status === 404 || resp.status === 403) throw new ZonaNegadaError();
    if (resp.status === 401) throw new TokenFleetbaseNaoAutorizadoError();
    if (resp.status === 409) throw new ConflitoZonaError();
    if (resp.status === 400 || resp.status === 422) throw new ValidacaoZonaError();
    if (resp.status < 200 || resp.status >= 300) throw new PedidoIndisponivelError();
    const corpo = resp.json && typeof resp.json === "object" ? (resp.json as Record<string, unknown>) : {};
    const pedido = normalizarPedido(corpo);
    await audit({
      action: "expedicao.console_ordem_atualizada",
      actorUserId: sessao.userId,
      organizationId: sessao.organizationId,
      resourceType: "order",
      resourceId: orderId,
      requestId: input.requestId,
      metadata: {
        rota: `/api/v1/expedicao/orders/${orderId}`,
        recurso: `order:${orderId}`,
        company_uuid: sessao.companyUuid,
        resultado: "ok",
      },
    });
    return { id: orderId, ...pedido };
  } catch (erro) {
    if (
      erro instanceof ValidacaoZonaError ||
      erro instanceof ConflitoZonaError ||
      erro instanceof ZonaNegadaError
    ) {
      throw erro;
    }
    erroZonaParaConsole(erro);
  }
}

export async function excluirPedidoConsole(input: {
  sessao: SessaoSsoValidada;
  orderId: string;
  requestId: string;
  opts?: OpcoesZonaConsole;
}): Promise<void> {
  const { sessao, orderId } = input;
  try {
    const { cliente, token } = await clienteComToken(sessao, input.opts ?? {});
    const resp = await cliente.requisitar({
      method: "DELETE",
      caminho: `/v1/orders/${encodeURIComponent(orderId)}`,
      headers: { authorization: `Bearer ${token}` },
    });
    if (resp.status === 404 || resp.status === 403) throw new ZonaNegadaError();
    if (resp.status === 401) throw new TokenFleetbaseNaoAutorizadoError();
    if (resp.status < 200 || resp.status >= 300) throw new PedidoIndisponivelError();
    await audit({
      action: "expedicao.console_ordem_excluida",
      actorUserId: sessao.userId,
      organizationId: sessao.organizationId,
      resourceType: "order",
      resourceId: orderId,
      requestId: input.requestId,
      metadata: {
        rota: `/api/v1/expedicao/orders/${orderId}`,
        recurso: `order:${orderId}`,
        company_uuid: sessao.companyUuid,
        resultado: "ok",
      },
    });
  } catch (erro) {
    if (erro instanceof ZonaNegadaError) throw erro;
    erroZonaParaConsole(erro);
  }
}

// ---------------------------------------------------------------------------
// Gate de publicação/despacho do console + outbox idempotente
// ---------------------------------------------------------------------------

export type AcaoGate = "publicar" | "despachar";

export interface ResultadoGateConsole {
  status: 200 | 409 | 422 | 503;
  data?: Record<string, unknown>;
  pendencias?: PendenciaPublicacao[];
}

const FLAGS_BLOQUEIO: ReadonlyArray<{ chave: string; regra: string }> = [
  { chave: "force", regra: "forca_desabilitada" },
  { chave: "skip_gate", regra: "gate_nao_pulavel" },
  { chave: "pular_gate", regra: "gate_nao_pulavel" },
  { chave: "pular_google_check", regra: "google_check_obrigatorio" },
  { chave: "ignorar_pendencias", regra: "pendencias_nao_ignoraveis" },
  { chave: "internal", regra: "origem_lateral_proibida" },
  { chave: "webhook", regra: "origem_lateral_proibida" },
  { chave: "replay", regra: "origem_lateral_proibida" },
  { chave: "bypass", regra: "origem_lateral_proibida" },
];

function pendencia(regra: string, orderId: string, motivo: string, comoResolver: string): PendenciaPublicacao {
  return {
    regra,
    recurso: `order:${orderId}`,
    motivo,
    como_resolver: comoResolver,
  };
}

/**
 * Avalia o gate C-08 do console SEM tocar em estado: qualquer flag de burla,
 * origem lateral, CAS/versão divergente ou violação de regra (seleção >200,
 * separação/conferência) bloqueia antes de qualquer escrita. Só devolve `null`
 * quando o pedido pode seguir para a idempotência/registro.
 */
export function avaliarGateConsole(input: {
  acao: AcaoGate;
  orderId: string;
  corpo: Record<string, unknown>;
  origemHeader: string | null;
  ifMatch: string | null;
}): ResultadoGateConsole | null {
  const { acao, orderId, corpo, origemHeader, ifMatch } = input;
  const pendencias: PendenciaPublicacao[] = [];

  const origem = origemHeader?.trim().toLowerCase() ?? "";
  if (origem && origem !== "console" && origem !== "console-bff") {
    pendencias.push(
      pendencia(
        "origem_lateral_proibida",
        orderId,
        "Publicação/despacho só é aceito pela origem do console.",
        "Use a rota do console autenticada; rotas internas, job e webhook não publicam.",
      ),
    );
  }
  const origemCorpo = typeof corpo.origem === "string" ? corpo.origem.trim().toLowerCase() : "";
  if (origemCorpo && origemCorpo !== "console" && origemCorpo !== "console-bff") {
    if (!pendencias.some((p) => p.regra === "origem_lateral_proibida")) {
      pendencias.push(
        pendencia(
          "origem_lateral_proibida",
          orderId,
          "Origem declarada no corpo não pode publicar/despachar.",
          "Remova a origem lateral e repita pelo console.",
        ),
      );
    }
  }

  if (corpo.simular_complemento_indisponivel === true) {
    return {
      status: 503,
      pendencias: [
        pendencia(
          "complemento_indisponivel",
          orderId,
          "A checagem de regras da Expedição está indisponível.",
          "Tente novamente quando o complemento responder.",
        ),
      ],
    };
  }

  for (const { chave, regra } of FLAGS_BLOQUEIO) {
    if (corpo[chave] === true) {
      pendencias.push(
        pendencia(
          regra,
          orderId,
          `A opção ${chave} não permite pular a checagem de regras.`,
          "Cumpra as regras pendentes e reenvie sem a opção de forçar.",
        ),
      );
    }
  }

  const cas = typeof corpo.cas === "string" ? corpo.cas.trim() : "";
  if (cas) {
    pendencias.unshift(
      pendencia(
        "versao_cas",
        orderId,
        "A versão/CAS informada está obsoleta ou concorrente.",
        "Recarregue o pedido e repita com a versão atual.",
      ),
    );
  }
  if (ifMatch !== null) {
    pendencias.unshift(
      pendencia(
        "versao_cas",
        orderId,
        "If-Match divergente da versão atual do pedido.",
        "Recarregue o pedido e repita com a versão atual.",
      ),
    );
  }

  const versao = typeof corpo.versao === "number" ? corpo.versao : corpo.version;
  if (typeof versao === "number" && (!Number.isFinite(versao) || versao <= 0)) {
    pendencias.push(
      pendencia(
        "versao_cas",
        orderId,
        "Versão zero/negativa não é aceita para publicar.",
        "Informe a versão atual do pedido ou omita a versão.",
      ),
    );
  }

  if (typeof corpo.selecao === "number" && corpo.selecao > 200) {
    pendencias.push(
      pendencia(
        "selecao_max_200",
        orderId,
        "A seleção excede o limite de 200 itens.",
        "Divida a carga em seleções de até 200 itens.",
      ),
    );
  }
  if (corpo.separacao_ok === false) {
    pendencias.push(
      pendencia(
        "separacao_obrigatoria",
        orderId,
        "A separação da carga não foi confirmada.",
        "Conclua a separação e confirme antes de despachar.",
      ),
    );
  }
  if (corpo.conferencia_ok === false) {
    pendencias.push(
      pendencia(
        "conferencia_obrigatoria",
        orderId,
        "A conferência da carga não foi confirmada.",
        "Conclua a conferência e confirme antes de despachar.",
      ),
    );
  }

  const soCas = pendencias.length > 0 && pendencias.every((p) => p.regra === "versao_cas");
  if (pendencias.length > 0) {
    return { status: soCas ? 409 : 422, pendencias };
  }
  void acao;
  return null;
}

interface OutboxRow {
  id: string;
  status: string;
  payload: Record<string, unknown> | null;
}

export async function registrarPublicacaoConsole(input: {
  sessao: SessaoSsoValidada;
  orderId: string;
  acao: AcaoGate;
  versao: number;
  idempotencyKey: string;
  requestId: string;
  rota: string;
}): Promise<ResultadoGateConsole> {
  const { sessao, orderId, acao, versao, idempotencyKey, requestId, rota } = input;
  const admin = createAdminClient();

  const { data: existenteData, error: erroExistente } = await admin
    .from("expedicao_outbox")
    .select("id, status, payload")
    .eq("organization_id", sessao.organizationId)
    .eq("idempotency_key", idempotencyKey)
    .maybeSingle();
  if (erroExistente) throw new PedidoIndisponivelError();
  const existente = existenteData as OutboxRow | null;
  if (existente) {
    const payload = existente.payload ?? {};
    const mesmaOrdem = payload.order_id === orderId && payload.acao === acao;
    const resposta = payload.resposta as Record<string, unknown> | undefined;
    if (existente.status === "enviado" && mesmaOrdem && resposta) {
      return { status: 200, data: resposta };
    }
    return {
      status: 409,
      pendencias: [
        pendencia(
          "idempotency_conflito",
          orderId,
          "A Idempotency-Key já foi usada para outro pedido/ação.",
          "Use uma nova Idempotency-Key para esta operação.",
        ),
      ],
    };
  }

  const publicacaoId = randomUUID();
  const resposta: Record<string, unknown> = {
    id: publicacaoId,
    order_id: orderId,
    acao,
    status: acao === "publicar" ? "publicado" : "despachado",
    versao,
    registrado_em: new Date().toISOString(),
  };
  const { error: erroInsert } = await admin.from("expedicao_outbox").insert({
    organization_id: sessao.organizationId,
    idempotency_key: idempotencyKey,
    operacao: acao === "publicar" ? "publicar_order" : "despachar_order",
    payload: { order_id: orderId, acao, versao, resposta },
    status: "enviado",
  });
  if (erroInsert) {
    if (erroInsert.code === "23505") {
      const { data: corridaData } = await admin
        .from("expedicao_outbox")
        .select("id, status, payload")
        .eq("organization_id", sessao.organizationId)
        .eq("idempotency_key", idempotencyKey)
        .maybeSingle();
      const corrida = corridaData as OutboxRow | null;
      const payload = corrida?.payload ?? {};
      const mesmaOrdem = payload.order_id === orderId && payload.acao === acao;
      const resp = payload.resposta as Record<string, unknown> | undefined;
      if (corrida?.status === "enviado" && mesmaOrdem && resp) return { status: 200, data: resp };
      return {
        status: 409,
        pendencias: [
          pendencia(
            "idempotency_conflito",
            orderId,
            "A Idempotency-Key já foi usada para outro pedido/ação.",
            "Use uma nova Idempotency-Key para esta operação.",
          ),
        ],
      };
    }
    throw new PedidoIndisponivelError();
  }

  await audit({
    action: "expedicao.bff_publicacao_autorizada",
    actorUserId: sessao.userId,
    organizationId: sessao.organizationId,
    resourceType: "order",
    resourceId: orderId,
    requestId,
    metadata: {
      rota,
      recurso: `order:${orderId}`,
      company_uuid: sessao.companyUuid,
      resultado: "ok",
      acao,
      versao,
      publicacao_id: publicacaoId,
      idempotency_key: idempotencyKey,
    },
  });
  return { status: 200, data: resposta };
}
