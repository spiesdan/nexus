/**
 * GET /api/v1/contacts/carteira/resumo — Carteira de Clientes agrupada por
 * cidade/UF canônica do IBGE, com total e contagem por status rápido.
 *
 * Leitura (viewer+), mesmo recorte da lista: organização explícita, sem
 * anonimizados nem mesclados, e os MESMOS filtros (`search`, `cidade` por
 * variantes IBGE, `uf`, `sem_cidade=1`, `carteira_status`, `proxima_acao`).
 * Contato sem cidade ou sem UF entra no grupo "Sem cidade/UF" — nunca chuta
 * UF de homônimo (Irati/PR e Irati/SC são grupos distintos).
 *
 * Resposta: `{ data: { grupos: [{ cidade, uf, rotulo, total, por_status }] } }`.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import {
  agruparCarteiraPorCidadeUf,
  aplicarEscopoDeContatos,
  aplicarFiltrosDaCarteira,
  lerQueryDeContatos,
  type LinhaDoResumo,
} from "@/lib/contacts/carteira-leitura";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const TAMANHO_DA_PAGINA = 1_000;
// Teto de 50 mil contatos: cobre a base da Bill com folga sem laço infinito.
const MAX_PAGINAS = 50;

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "contacts" });
  if (!authz.ok) return authz.response;

  const qsParsed = lerQueryDeContatos(new URL(req.url));
  if (!qsParsed.success) {
    return fail("validation_failed", "Query inválida.", 422, {
      details: qsParsed.error.flatten().fieldErrors as Record<string, unknown>,
      requestId,
    });
  }

  const supabase = await createClient();
  const linhas: LinhaDoResumo[] = [];
  let truncado = false;

  for (let pagina = 0; pagina < MAX_PAGINAS; pagina++) {
    const de = pagina * TAMANHO_DA_PAGINA;
    const base = aplicarEscopoDeContatos(
      supabase.from("contacts").select("cidade, uf, carteira_status"),
      authz.org.orgId,
    ).order("id", { ascending: true });
    const consulta = aplicarFiltrosDaCarteira(base, qsParsed.data);
    const { data, error } = await consulta.range(de, de + TAMANHO_DA_PAGINA - 1);

    if (error) {
      return fail("internal_error", "Erro ao calcular o resumo da carteira.", 500, { requestId });
    }

    const paginaAtual = (data ?? []) as LinhaDoResumo[];
    linhas.push(...paginaAtual);
    if (paginaAtual.length < TAMANHO_DA_PAGINA) break;
    if (pagina === MAX_PAGINAS - 1) truncado = true;
  }

  const grupos = agruparCarteiraPorCidadeUf(linhas);

  return ok(
    { grupos },
    {
      requestId,
      meta: {
        total_contatos: linhas.length,
        truncado,
      },
    },
  );
}
