/**
 * PARSING DA LISTA DE CARGAS — um helper para o contrato antigo e o mapa.
 *
 * C3 do contrato B1: `GET /api/v1/shipments/mapa` usa o MESMO schema, parsing
 * e mensagens de `pagina`/`limite`/`busca`/`status` do `GET /api/v1/shipments`,
 * e os filtros de cidade/equipe/período seguem o mesmo estilo de nomes. O
 * contrato do `GET /shipments` NÃO muda: ele continua sem cidade/equipe/período
 * e o `status` inválido lá segue ignorado como antes.
 *
 * A busca também vive aqui (`filtrosOrDaBuscaDaCarga`): cada termo é literal
 * (`termosDeBusca` remove curingas e o DSL do `or=`) e vira uma condição `or=`
 * própria, que o PostgREST combina com E — exatamente o que a lista já fazia.
 */
import { z } from "zod";

import { termoDeBusca, termosDeBusca } from "@/lib/api/busca";
import type { createClient } from "@/lib/supabase/server";

type ClienteDeLeitura = Awaited<ReturnType<typeof createClient>>;

export const ERRO_LISTA_DE_CARGAS = "pagina/limite inválidos (limite até 200).";

const campoPagina = z.coerce.number().int().min(1).default(1);
const campoLimite = z.coerce.number().int().min(1).max(200).default(50);
const campoBusca = z.string().trim().max(120).optional();

/** Schema do `GET /api/v1/shipments` — inalterado (status é texto livre). */
export const listaDeCargasQuerySchema = z.object({
  pagina: campoPagina,
  limite: campoLimite,
  busca: campoBusca,
  status: z.string().trim().optional(),
});

export type ListaDeCargasQuery = z.infer<typeof listaDeCargasQuerySchema>;

export function extrairListaDeCargas(sp: URLSearchParams): Record<string, string | undefined> {
  return {
    pagina: sp.get("pagina") ?? undefined,
    limite: sp.get("limite") ?? undefined,
    busca: sp.get("busca") ?? undefined,
    status: sp.get("status") ?? undefined,
  };
}

/**
 * Condições de UM termo de busca nos campos da PRÓPRIA carga (número, placa,
 * motorista). O nome do cliente vive em outro recurso (via `shipment_orders`)
 * e é resolvido separadamente com `referencedTable` — PostgREST 16 não aceita
 * caminho pontilhado dentro de `or=(...)` (PGRST100).
 */
export function condicoesDeBuscaDaCarga(termo: string): string[] {
  const filtros = [
    `placa.ilike.%${termo}%`,
    `motorista_nome.ilike.%${termo}%`,
  ];
  const numero = /^\d{1,9}$/.test(termo) ? Number(termo) : null;
  if (numero != null) filtros.push(`numero.eq.${numero}`);
  return filtros;
}

/** Condição de UM termo no nome do cliente (recurso embutido). */
export function condicaoDeBuscaPorCliente(termo: string): string {
  return `cliente_nome.ilike.%${termo}%`;
}

/** Termo único e literal para filtros parciais (cidade/equipe) — "" = não filtrar. */
export function termoLiteralDeFiltro(valor: string | undefined): string {
  return valor ? termoDeBusca(valor) : "";
}

/** Filtros base aplicados em QUALQUER consulta de cargas (mapa/lista/busca). */
export interface FiltrosBaseDeCargas {
  organizationId: string;
  status?: string | readonly string[];
  de?: string;
  ate?: string;
  cidade?: string;
  equipe?: string;
}

export interface CorrespondenciaDeBuscaDeCargas {
  /** IDs que casam TODOS os termos, já ordenados por created_at DESC, id DESC. */
  ids: string[];
  erro: string | null;
}

const TAMANHO_DA_PAGINA_DE_IDS = 1000;

/**
 * Uma cláusula da busca (um termo, uma origem): só `id`/`created_at`.
 *
 * `carga` usa o `or=` de nível superior (placa/motorista/número). `cliente`
 * usa `or=` com `referencedTable` no recurso embutido — a forma aceita pelo
 * PostgREST real. Os filtros base (org, status, período, cidade, equipe) são
 * aplicados nos dois lados.
 */
async function idsDaClausula(
  supabase: ClienteDeLeitura,
  filtros: FiltrosBaseDeCargas,
  termo: string,
  variante: "carga" | "cliente",
): Promise<{ linhas: { id: string; created_at: string }[]; erro: string | null }> {
  const termoCidade = termoLiteralDeFiltro(filtros.cidade);
  const embeds: string[] = [];
  if (variante === "cliente") embeds.push("commercial_orders!inner(cliente_nome)");
  if (termoCidade) embeds.push("shipment_destinations!inner(cidade)");
  const select =
    embeds.length > 0
      ? `id, created_at, shipment_orders!inner(${embeds.join(", ")})`
      : "id, created_at";

  const linhas: { id: string; created_at: string }[] = [];
  let inicio = 0;
  while (true) {
    let q = supabase
      .from("shipments")
      .select(select)
      .eq("organization_id", filtros.organizationId);

    const status = filtros.status;
    if (typeof status === "string") q = q.eq("status", status);
    else if (status && status.length > 0) q = q.in("status", [...status]);
    if (filtros.de) q = q.gte("created_at", filtros.de);
    if (filtros.ate) q = q.lte("created_at", filtros.ate);
    for (const termoEquipe of filtros.equipe ? termosDeBusca(filtros.equipe) : []) {
      q = q.or(`motorista_nome.ilike.%${termoEquipe}%,placa.ilike.%${termoEquipe}%`);
    }
    if (termoCidade) {
      q = q.or(`cidade.ilike.%${termoCidade}%`, {
        referencedTable: "shipment_orders.shipment_destinations",
      });
    }
    if (variante === "carga") {
      q = q.or(condicoesDeBuscaDaCarga(termo).join(","));
    } else {
      q = q.or(condicaoDeBuscaPorCliente(termo), {
        referencedTable: "shipment_orders.commercial_orders",
      });
    }

    const { data, error } = await q
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(inicio, inicio + TAMANHO_DA_PAGINA_DE_IDS - 1);
    if (error) {
      return { linhas: [], erro: "Não foi possível listar as cargas." };
    }
    const lote = (data ?? []) as unknown as { id: string; created_at: string }[];
    linhas.push(...lote.map((l) => ({ id: l.id, created_at: l.created_at })));
    if (lote.length < TAMANHO_DA_PAGINA_DE_IDS) break;
    inicio += TAMANHO_DA_PAGINA_DE_IDS;
  }
  return { linhas, erro: null };
}

/**
 * Busca de cargas por termos (literal, como `termosDeBusca`): cada termo casa
 * placa/motorista/número OU nome do cliente; termos diferentes são E. Como o
 * PostgREST não faz OR entre a tabela e um recurso embutido, cada termo é
 * resolvido em duas cláusulas (carga + cliente), unidas por termo e
 * intersectadas entre termos. O resultado é ordenado como a lista
 * (`created_at DESC, id DESC`).
 */
export async function buscarIdsDeCargasPorTermos(
  supabase: ClienteDeLeitura,
  filtros: FiltrosBaseDeCargas,
  termos: readonly string[],
): Promise<CorrespondenciaDeBuscaDeCargas> {
  if (termos.length === 0) return { ids: [], erro: null };

  const clausulas = await Promise.all(
    termos.flatMap((termo) => [
      idsDaClausula(supabase, filtros, termo, "carga"),
      idsDaClausula(supabase, filtros, termo, "cliente"),
    ]),
  );
  const falha = clausulas.find((c) => c.erro);
  if (falha) return { ids: [], erro: falha.erro ?? "Não foi possível listar as cargas." };

  const porTermo: Map<string, string>[] = [];
  const criadoEm = new Map<string, string>();
  for (let i = 0; i < termos.length; i++) {
    const uniao = new Map<string, string>();
    for (const linha of [...clausulas[2 * i]!.linhas, ...clausulas[2 * i + 1]!.linhas]) {
      uniao.set(linha.id, linha.created_at);
      criadoEm.set(linha.id, linha.created_at);
    }
    porTermo.push(uniao);
  }

  let ids = [...porTermo[0]!.keys()];
  for (let i = 1; i < porTermo.length; i++) {
    const termo = porTermo[i]!;
    ids = ids.filter((id) => termo.has(id));
  }
  ids.sort((a, b) => {
    const ta = Date.parse(criadoEm.get(a) ?? "");
    const tb = Date.parse(criadoEm.get(b) ?? "");
    const tempoA = Number.isFinite(ta) ? ta : 0;
    const tempoB = Number.isFinite(tb) ? tb : 0;
    if (tempoA !== tempoB) return tempoB - tempoA;
    if (a === b) return 0;
    return a < b ? 1 : -1;
  });

  return { ids, erro: null };
}

export const STATUS_DO_MAPA = ["montando", "em_rota"] as const;
export type StatusDoMapa = (typeof STATUS_DO_MAPA)[number];

const campoTextoDeFiltro = z
  .string()
  .trim()
  .max(120)
  .optional();

const campoInstante = z.string().trim().max(40).optional();

/** Schema do `GET /api/v1/shipments/mapa` (status é validado à parte). */
export const mapaQuerySchema = z.object({
  pagina: campoPagina,
  limite: campoLimite,
  busca: campoBusca,
  cidade: campoTextoDeFiltro,
  equipe: campoTextoDeFiltro,
  de: campoInstante,
  ate: campoInstante,
});

const SO_DATA_UTC = /^\d{4}-\d{2}-\d{2}$/;
const ISO_COM_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;

function dataCivilValida(ano: number, mes: number, dia: number): boolean {
  if (!Number.isFinite(ano) || !Number.isFinite(mes) || !Number.isFinite(dia)) return false;
  const d = new Date(Date.UTC(ano, mes - 1, dia));
  return (
    d.getUTCFullYear() === ano &&
    d.getUTCMonth() === mes - 1 &&
    d.getUTCDate() === dia
  );
}

/**
 * `YYYY-MM-DD` vira o dia inteiro em UTC (`de` = 00:00:00.000Z, `ate` =
 * 23:59:59.999Z); ISO-8601 com offset é normalizado para UTC. Inválido = null.
 */
export function instanteDoFiltro(valor: string, fimDoDia: boolean): string | null {
  const v = valor.trim();
  if (SO_DATA_UTC.test(v)) {
    const [ano, mes, dia] = v.split("-").map(Number);
    if (!dataCivilValida(ano!, mes!, dia!)) return null;
    return `${v}T${fimDoDia ? "23:59:59.999" : "00:00:00.000"}Z`;
  }
  if (!ISO_COM_OFFSET.test(v)) return null;
  const [ano, mes, dia] = v.slice(0, 10).split("-").map(Number);
  if (!dataCivilValida(ano!, mes!, dia!)) return null;
  const ms = Date.parse(v);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

/**
 * `status` do mapa: `montando` e/ou `em_rota` (vírgula ou parâmetro repetido).
 * Default = as duas cargas ativas. Concluída/cancelada ou desconhecido → 422.
 */
export function parseStatusDoMapa(
  valores: readonly string[],
): { ok: true; status: StatusDoMapa[] } | { ok: false; invalidos: string[] } {
  const tokens = valores
    .flatMap((v) => v.split(","))
    .map((s) => s.trim())
    .filter(Boolean);
  if (tokens.length === 0) return { ok: true, status: [...STATUS_DO_MAPA] };
  const invalidos = tokens.filter((t) => !(STATUS_DO_MAPA as readonly string[]).includes(t));
  if (invalidos.length > 0) return { ok: false, invalidos: [...new Set(invalidos)] };
  return { ok: true, status: [...new Set(tokens)] as StatusDoMapa[] };
}

export interface FiltrosDoMapa {
  status: StatusDoMapa[];
  pagina: number;
  limite: number;
  busca?: string;
  cidade?: string;
  equipe?: string;
  de?: string;
  ate?: string;
}

export type ResultadoFiltrosDoMapa =
  | { ok: true; filtros: FiltrosDoMapa }
  | { ok: false; message: string; details: Record<string, unknown> };

export function interpretarFiltrosDoMapa(sp: URLSearchParams): ResultadoFiltrosDoMapa {
  const parsed = mapaQuerySchema.safeParse({
    pagina: sp.get("pagina") ?? undefined,
    limite: sp.get("limite") ?? undefined,
    busca: sp.get("busca") ?? undefined,
    cidade: sp.get("cidade") ?? undefined,
    equipe: sp.get("equipe") ?? undefined,
    de: sp.get("de") ?? undefined,
    ate: sp.get("ate") ?? undefined,
  });
  if (!parsed.success) {
    return {
      ok: false,
      message: ERRO_LISTA_DE_CARGAS,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    };
  }

  const status = parseStatusDoMapa(sp.getAll("status"));
  if (!status.ok) {
    return {
      ok: false,
      message: "status inválido: use montando e/ou em_rota.",
      details: { status: status.invalidos },
    };
  }

  const fieldErrors: Record<string, string[]> = {};
  const de = parsed.data.de ? instanteDoFiltro(parsed.data.de, false) : null;
  const ate = parsed.data.ate ? instanteDoFiltro(parsed.data.ate, true) : null;
  if (parsed.data.de && !de) {
    fieldErrors.de = ["Data inválida: use YYYY-MM-DD ou ISO-8601 com offset."];
  }
  if (parsed.data.ate && !ate) {
    fieldErrors.ate = ["Data inválida: use YYYY-MM-DD ou ISO-8601 com offset."];
  }
  if (Object.keys(fieldErrors).length > 0) {
    return { ok: false, message: "Filtros de período inválidos.", details: fieldErrors };
  }
  if (de && ate && de > ate) {
    return {
      ok: false,
      message: "de deve ser menor ou igual a ate.",
      details: { de, ate },
    };
  }

  return {
    ok: true,
    filtros: {
      status: status.status,
      pagina: parsed.data.pagina,
      limite: parsed.data.limite,
      busca: parsed.data.busca || undefined,
      cidade: parsed.data.cidade || undefined,
      equipe: parsed.data.equipe || undefined,
      de: de ?? undefined,
      ate: ate ?? undefined,
    },
  };
}
