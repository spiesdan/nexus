/**
 * GET  /api/v1/products — o catálogo da organização ativa.
 * POST /api/v1/products — cadastra um produto.
 *
 * Escrita exige `admin` (ou platform admin): preço de venda não se altera com
 * papel de leitura, e é o motivo de este catálogo não morar na tabela da
 * Nuvemshop, cuja policy é org-flat sem checagem de papel.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import {
  filtroIlikeDeCandidatosNoBanco,
  ordenarProdutosDaBusca,
} from "@/lib/catalogo/busca-para-pedido";
import { pendenciasParaFieldErrors, problemasDoProdutoRtc } from "@/lib/fiscal/rtc-produto";
import { COLUNAS_DO_PRODUTO, produtoCreateSchema } from "@/lib/schemas/produtos";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "catalog_products" });
  if (!authz.ok) return authz.response;

  const busca = req.nextUrl.searchParams.get("busca")?.trim() ?? "";

  // O teto é EXPLICITO e ajustável, não um 500 solto no fim do `limit`.
  //
  // A instalação real tem 635 produtos e o editor de itens do pedido precisa do
  // catálogo inteiro para o seletor: com 500 fixos, os produtos além do 500º
  // simplesmente não apareceriam — e o usuário veria "o produto não existe" sem
  // nenhuma pista do motivo. Falha silenciosa é a pior das três.
  //
  // O padrão continua 500: quem não pede mais, não paga mais.
  const bruto = Number(req.nextUrl.searchParams.get("limite") ?? 500);
  const limite = Number.isFinite(bruto) ? Math.min(Math.max(Math.trunc(bruto), 1), 2000) : 500;
  const supabase = await createClient();

  /**
   * O CÓDIGO EXATO/EAN VEM PRIMEIRO — e é uma consulta separada de propósito.
   *
   * O leitor de código de barras digita o EAN e aperta Enter. O pedido pede
   * `limite=12`, e a lista é ordenada por `ativo`/`nome`: num catálogo grande,
   * o produto do código bipado poderia ficar FORA dos 12 — então a tela diria
   * "nenhum produto encontrado" para um produto que existe.
   *
   * `.eq("codigo", busca)` bate no índice único `(organization_id, codigo)`,
   * então é uma leitura por chave, não uma varredura. Não existe coluna `ean`
   * em `catalog_products`: o EAN mora em `codigo`, que é a identidade do
   * produto (é por ela que o leitor e a planilha reconhecem o mesmo item).
   */
  let exato: unknown = null;
  if (busca !== "") {
    const { data } = await supabase
      .from("catalog_products")
      .select(COLUNAS_DO_PRODUTO)
      .eq("organization_id", authz.org.orgId)
      .eq("codigo", busca)
      .maybeSingle();
    exato = data ?? null;
  }

  /**
   * BUSCA POR PALAVRA-CHAVE: a mesma régua do agente (`lib/catalogo/busca.ts`)
   * com ranking para o seletor do pedido — código exato/EAN, depois nome,
   * depois marca. Sem o `ilike` da frase inteira: "saco lixo 100" precisa
   * achar "SACO DE LIXO 100L C/100 AMARELO".
   *
   * O defeito de 18/12/2026: pedir `.limit(2000)` do catálogo inteiro não
   * traz 2000 — o PostgREST corta em `PGRST_DB_MAX_ROWS` (1000 no self-host).
   * Com 1.132 ativos, os três VERDINHA (posições 1.128–1.130) ficavam fora do
   * lote e a busca dizia "nenhum produto encontrado" para produto ativo.
   *
   * Agora o FILTRO VAI AO BANCO antes do limite, derivado da mesma
   * tokenização de `lib/catalogo/busca.ts` (ver
   * `filtroIlikeDeCandidatosNoBanco`): o corte do servidor acontece sobre os
   * candidatos que interessam, não sobre o catálogo inteiro. O `limite` pedido
   * só é aplicado depois do ranking; a leitura exata por chave continua sendo
   * consulta separada, com o exato/EAN no topo mesmo além do corte.
   */
  let q = supabase
    .from("catalog_products")
    .select(COLUNAS_DO_PRODUTO)
    .eq("organization_id", authz.org.orgId);

  if (busca === "") {
    q = q.order("ativo", { ascending: false }).order("nome").limit(limite);
  } else {
    const filtro = filtroIlikeDeCandidatosNoBanco(busca);
    if (filtro !== null) q = q.or(filtro);
    q = q.order("ativo", { ascending: false }).order("nome").limit(2000);
  }

  const { data, error } = await q;

  if (error) return fail("internal_error", "Erro ao listar os produtos.", 500, { requestId });
  const linhas = (data ?? []) as unknown as {
    id: string;
    codigo: string;
    nome: string;
    marca?: string | null;
    categoria?: string | null;
  }[];
  if (busca === "") return ok(linhas, { requestId });

  const exatoComId = exato as unknown as (typeof linhas)[number] | null;
  const ordenada = ordenarProdutosDaBusca(
    linhas,
    busca,
    exatoComId ? [exatoComId] : [],
  ).slice(0, limite);
  return ok(ordenada, { requestId });
}

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("admin", {
    requestId,
    resource: "catalog_products",
    allowPlatformAdmin: true,
  });
  if (!authz.ok) return authz.response;

  const parsed = produtoCreateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", "Dados inválidos.", 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }
  const problemasRtc = problemasDoProdutoRtc(parsed.data);
  if (problemasRtc.length > 0) {
    return fail("validation_failed", "Dados inválidos.", 422, {
      requestId,
      details: pendenciasParaFieldErrors(problemasRtc),
    });
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("catalog_products")
    .insert({ ...parsed.data, organization_id: authz.org.orgId, origem: "manual" })
    .select(COLUNAS_DO_PRODUTO)
    .single();

  if (error) {
    // 23505 = já existe produto com este código nesta organização. A recusa
    // nomeia o campo porque quem lê é quem digitou.
    if (error.code === "23505") {
      return fail("conflict", "Já existe um produto com esse código.", 409, { requestId });
    }
    return fail("internal_error", "Erro ao salvar o produto.", 500, { requestId });
  }

  await audit({
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    action: "catalog_product.created",
    resourceType: "catalog_products",
    resourceId: (data as unknown as { id: string }).id,
    requestId,
  });

  // 0256: se o NCM veio da busca na tabela IBPT, o rastro do momento é separado
  // — `created` diz que o produto nasceu; este diz que a máquina escolheu o
  // código e a pessoa salvou por cima, que é o dado que a revisão de nota lê.
  if (parsed.data.ncm_origem === "sugerido") {
    await audit({
      organizationId: authz.org.orgId,
      actorUserId: authz.user.id,
      action: "catalog_product.ncm_sugerido",
      resourceType: "catalog_products",
      resourceId: (data as unknown as { id: string }).id,
      requestId,
    });
  }

  return ok(data, { requestId, status: 201 });
}
