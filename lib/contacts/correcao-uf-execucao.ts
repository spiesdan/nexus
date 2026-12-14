/**
 * ORQUESTRAÇÃO DO ENSAIO E DA ESCRITA DA CORREÇÃO DE UF.
 *
 * A regra é pura (`planejar-correcao-uf.ts`); aqui mora só o que depende do
 * banco e do ViaCEP: ler a base inteira por keyset (sem teto de 500), juntar
 * os contatos com NF-e viva/emitida, as confirmações humanas e as provas de CEP
 * (com cache por CEP e teto por rodada). Nada aqui escreve: o ensaio usa isto
 * e a rota de correção recalcula o mesmo plano para conferir o hash antes da
 * RPC atômica.
 */
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

import { buscarCep, ErroDeCep, normalizarCep } from "@/lib/brasil/cep";

import {
  contatosQuePrecisamDeCep,
  montarPlano,
  serializarItensCorrigiveis,
  type ContatoParaCorrecaoUf,
  type PlanoCorrecaoUf,
  type ProvaCep,
  type ResumoPlanoCorrecaoUf,
} from "./planejar-correcao-uf";

/** Página do keyset por id. Sem offset; o cursor é o último id da página. */
export const PAGINA_CONTATOS_UF = 1000;

/** Teto de CEPs distintos consultados por rodada (homônimo com CEP e sem nota). */
export const LIMITE_CEPS_POR_RODADA = 200;

/** Concorrência limitada para não segurar a rota por 200 timeouts em série. */
const CONCORRENCIA_CEP = 8;

export interface ProvaCepExterna {
  cidade: string;
  uf: string;
}

export interface DependenciasCorrecaoUf {
  buscarCep?: (cep: string) => Promise<ProvaCepExterna>;
  limiteCeps?: number;
}

export interface PlanoDaOrganizacao {
  plano: PlanoCorrecaoUf;
  resumo: ResumoPlanoCorrecaoUf;
  hash: string;
  contatosComNota: ReadonlySet<string>;
  confirmacoes: ReadonlyMap<string, string>;
  quantidadeContatos: number;
}

function deCepErro(err: unknown): ProvaCep {
  if (err instanceof ErroDeCep) {
    if (err.codigo === "nao_encontrado") return { estado: "nao_encontrado" };
    if (err.codigo === "cep_invalido") return { estado: "ausente" };
  }
  return { estado: "indisponivel" };
}

/**
 * Lê todos os contatos da organização por keyset (`id > cursor`). A mesma
 * ordem é usada pelo ensaio e pela escrita; o hash cobre todas as páginas.
 */
export async function carregarTodosContatos(
  admin: SupabaseClient,
  organizationId: string,
  tamanhoPagina = PAGINA_CONTATOS_UF,
): Promise<ContatoParaCorrecaoUf[]> {
  const todos: ContatoParaCorrecaoUf[] = [];
  let cursor: string | null = null;
  for (;;) {
    let q = admin
      .from("contacts")
      .select("id, cidade, uf, cep, is_anonymized, is_merged_into")
      .eq("organization_id", organizationId)
      .order("id", { ascending: true })
      .limit(tamanhoPagina);
    if (cursor) q = q.gt("id", cursor);
    const { data, error } = await q;
    if (error) throw new Error(`leitura dos contatos falhou: ${error.message}`);
    const lote = (data ?? []) as unknown as ContatoParaCorrecaoUf[];
    todos.push(...lote);
    if (lote.length < tamanhoPagina) break;
    const ultimo = lote[lote.length - 1]?.id;
    if (!ultimo || ultimo === cursor) break;
    cursor = ultimo;
  }
  return todos;
}

export async function carregarContatosComNota(
  admin: SupabaseClient,
  organizationId: string,
): Promise<Set<string>> {
  const { data, error } = await admin.rpc("fn_contact_uf_contatos_com_nota", {
    p_organization_id: organizationId,
  });
  if (error) throw new Error(`leitura das notas falhou: ${error.message}`);
  const ids = new Set<string>();
  for (const linha of (data ?? []) as unknown[]) {
    if (typeof linha === "string") ids.add(linha);
    else if (linha && typeof linha === "object" && "contact_id" in linha) {
      const id = (linha as { contact_id?: unknown }).contact_id;
      if (typeof id === "string") ids.add(id);
    }
  }
  return ids;
}

export async function carregarConfirmacoes(
  admin: SupabaseClient,
  organizationId: string,
): Promise<Map<string, string>> {
  const { data, error } = await admin
    .from("contact_uf_decisions")
    .select("contact_id, uf_confirmada")
    .eq("organization_id", organizationId)
    .eq("tipo", "confirmacao")
    .eq("estado", "confirmada");
  if (error) throw new Error(`leitura das confirmações falhou: ${error.message}`);
  const mapa = new Map<string, string>();
  for (const linha of (data ?? []) as unknown as {
    contact_id?: string | null;
    uf_confirmada?: string | null;
  }[]) {
    if (linha.contact_id && linha.uf_confirmada) mapa.set(linha.contact_id, linha.uf_confirmada);
  }
  return mapa;
}

/**
 * Busca o ViaCEP só para quem precisa (homônimo, com CEP, sem nota e fora de
 * LGPD), uma vez por CEP distinto (cache) e até o teto da rodada. Offline vira
 * `indisponivel` = revisão, nunca escrita.
 */
export async function coletarProvasCep(
  contatos: readonly ContatoParaCorrecaoUf[],
  contatosComNota: ReadonlySet<string>,
  deps: DependenciasCorrecaoUf = {},
): Promise<Map<string, ProvaCep>> {
  const ids = contatosQuePrecisamDeCep(contatos, contatosComNota);
  const porId = new Map(contatos.map((c) => [c.id, c]));
  const porCep = new Map<string, string[]>();
  for (const id of ids) {
    const cep = normalizarCep(porId.get(id)?.cep);
    if (!cep) continue;
    const lista = porCep.get(cep) ?? [];
    lista.push(id);
    porCep.set(cep, lista);
  }

  const buscar =
    deps.buscarCep ??
    (async (cep: string) => {
      const r = await buscarCep(cep);
      return { cidade: r.cidade, uf: r.uf };
    });
  const limite = Math.max(0, deps.limiteCeps ?? LIMITE_CEPS_POR_RODADA);
  const ceps = [...porCep.keys()];
  const consultados = ceps.slice(0, limite);
  const excedentes = ceps.slice(limite);
  const provaPorCep = new Map<string, ProvaCep>();

  for (let i = 0; i < consultados.length; i += CONCORRENCIA_CEP) {
    const bloco = consultados.slice(i, i + CONCORRENCIA_CEP);
    const resultados = await Promise.all(
      bloco.map(async (cep) => {
        try {
          const r = await buscar(cep);
          return [cep, { estado: "ok", cep, localidade: r.cidade, uf: r.uf } as ProvaCep] as const;
        } catch (err) {
          return [cep, deCepErro(err)] as const;
        }
      }),
    );
    for (const [cep, prova] of resultados) provaPorCep.set(cep, prova);
  }

  const provas = new Map<string, ProvaCep>();
  for (const [cep, listaIds] of porCep) {
    const prova = provaPorCep.get(cep) ?? ({ estado: "indisponivel" } as ProvaCep);
    for (const id of listaIds) provas.set(id, prova);
  }
  for (const cep of excedentes) {
    for (const id of porCep.get(cep) ?? []) provas.set(id, { estado: "indisponivel" });
  }
  return provas;
}

export function hashDoPlano(plano: PlanoCorrecaoUf): string {
  return createHash("sha256").update(serializarItensCorrigiveis(plano)).digest("hex");
}

/**
 * Monta o plano da organização inteira (read-only). Duas chamadas com a mesma
 * base e mesmas respostas de CEP devolvem o mesmo hash.
 */
export async function montarPlanoDaOrganizacao(
  admin: SupabaseClient,
  organizationId: string,
  deps: DependenciasCorrecaoUf = {},
): Promise<PlanoDaOrganizacao> {
  const [contatos, contatosComNota, confirmacoes] = await Promise.all([
    carregarTodosContatos(admin, organizationId),
    carregarContatosComNota(admin, organizationId),
    carregarConfirmacoes(admin, organizationId),
  ]);
  const provasCep = await coletarProvasCep(contatos, contatosComNota, deps);
  const plano = montarPlano(contatos, { contatosComNota, provasCep, confirmacoes });
  return {
    plano,
    resumo: plano.resumo,
    hash: hashDoPlano(plano),
    contatosComNota,
    confirmacoes,
    quantidadeContatos: contatos.length,
  };
}
