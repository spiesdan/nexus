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

import type { SupabaseClient } from "@supabase/supabase-js";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import {
  filtroIlikeDeCandidatosNoBanco,
  ordenarProdutosDaBusca,
} from "@/lib/catalogo/busca-para-pedido";
import { eanValido, normalizarEan } from "@/lib/catalogo/ean";
import { pendenciasParaFieldErrors, problemasDoProdutoRtc } from "@/lib/fiscal/rtc-produto";
import { COLUNAS_DO_PRODUTO, produtoCreateSchema } from "@/lib/schemas/produtos";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

interface LinhaDoCatalogo {
  id: string;
  codigo: string;
  ean?: string | null;
  nome: string;
  marca?: string | null;
  categoria?: string | null;
}

const TENTATIVAS_CODIGO_AUTOMATICO = 5;

/**
 * O PostgREST devolve o nome do índice no `message` do 23505. O índice de EAN
 * é o único que devolve a mensagem própria de EAN; o de código continua sendo
 * a identidade por `(organization_id, codigo)`.
 */
function ehConflitoDeEan(erro: { message?: string | null }): boolean {
  return (erro.message ?? "").includes("catalog_products_org_ean_key");
}

type ResultadoInsercao =
  | { ok: true; data: unknown }
  | { ok: false; conflito: "codigo" | "ean" | null };

async function inserirProduto(
  supabase: SupabaseClient,
  dados: Record<string, unknown>,
  codigo: string,
): Promise<ResultadoInsercao> {
  const { data, error } = await supabase
    .from("catalog_products")
    .insert({ ...dados, codigo })
    .select(COLUNAS_DO_PRODUTO)
    .single();

  if (!error) return { ok: true, data };
  if (error.code === "23505") {
    return { ok: false, conflito: ehConflitoDeEan(error) ? "ean" : "codigo" };
  }
  return { ok: false, conflito: null };
}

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
   * `.eq("codigo", busca)` bate no índice único `(organization_id, codigo)` e
   * `.eq("ean", busca)` no parcial `(organization_id, ean)`; são leituras por
   * chave, não varredura. O EAN legado continua morando em `codigo` — os dois
   * campos casam, e a resposta deduplica pelo id.
   */
  let exatos: LinhaDoCatalogo[] = [];
  if (busca !== "") {
    const eanDaBusca = eanValido(busca) ? normalizarEan(busca) : null;
    const [porCodigo, porEan] = await Promise.all([
      supabase
        .from("catalog_products")
        .select(COLUNAS_DO_PRODUTO)
        .eq("organization_id", authz.org.orgId)
        .eq("codigo", busca)
        .maybeSingle(),
      eanDaBusca === null
        ? Promise.resolve({ data: null, error: null })
        : supabase
            .from("catalog_products")
            .select(COLUNAS_DO_PRODUTO)
            .eq("organization_id", authz.org.orgId)
            .eq("ean", eanDaBusca)
            .maybeSingle(),
    ]);
    const porId = new Map<string, LinhaDoCatalogo>();
    for (const resposta of [porCodigo, porEan]) {
      const linha = (resposta.error ? null : resposta.data) as LinhaDoCatalogo | null;
      if (linha) porId.set(linha.id, linha);
    }
    exatos = [...porId.values()];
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
  const linhas = (data ?? []) as unknown as LinhaDoCatalogo[];
  if (busca === "") return ok(linhas, { requestId });

  const ordenada = ordenarProdutosDaBusca(linhas, busca, exatos).slice(0, limite);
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
  const { codigo: codigoInformado, ...dadosDoProduto } = parsed.data;
  const dadosBase = {
    ...dadosDoProduto,
    organization_id: authz.org.orgId,
    origem: "manual",
  };

  // Código omitido/vazio → o banco avança o contador da org e devolve
  // P-000001, P-000002... (atômico, nunca reutiliza). Código informado continua
  // sendo a identidade explícita (compatibilidade/importação/API). Em ambos o
  // índice único `(organization_id, codigo)` é a fonte de verdade; se um código
  // P-xxxxxx já existia manualmente, o RPC pula e, numa corrida, o laço tenta o
  // próximo número.
  let data: unknown = null;
  if (codigoInformado !== undefined) {
    const resultado = await inserirProduto(supabase, dadosBase, codigoInformado);
    if (!resultado.ok) {
      if (resultado.conflito === "ean") {
        return fail("conflict", "Já existe um produto com esse EAN.", 409, {
          requestId,
          details: { ean: ["Já existe um produto com esse EAN."] },
        });
      }
      if (resultado.conflito === "codigo") {
        return fail("conflict", "Já existe um produto com esse código.", 409, {
          requestId,
          details: { codigo: ["Já existe um produto com esse código."] },
        });
      }
      return fail("internal_error", "Erro ao salvar o produto.", 500, { requestId });
    }
    data = resultado.data;
  } else {
    for (let tentativa = 0; tentativa < TENTATIVAS_CODIGO_AUTOMATICO; tentativa += 1) {
      const { data: codigoGerado, error: erroCodigo } = await supabase.rpc(
        "fn_proximo_codigo_produto",
        { p_org: authz.org.orgId },
      );
      if (
        erroCodigo ||
        typeof codigoGerado !== "string" ||
        !/^P-\d{6,}$/.test(codigoGerado)
      ) {
        return fail("internal_error", "Erro ao gerar o código do produto.", 500, { requestId });
      }
      const resultado = await inserirProduto(supabase, dadosBase, codigoGerado);
      if (resultado.ok) {
        data = resultado.data;
        break;
      }
      if (resultado.conflito === "ean") {
        return fail("conflict", "Já existe um produto com esse EAN.", 409, {
          requestId,
          details: { ean: ["Já existe um produto com esse EAN."] },
        });
      }
      if (resultado.conflito === "codigo") continue;
      return fail("internal_error", "Erro ao salvar o produto.", 500, { requestId });
    }
    if (data === null) {
      return fail(
        "conflict",
        "Não foi possível gerar um código único para o produto. Tente novamente.",
        409,
        { requestId },
      );
    }
  }

  const produtoId = (data as unknown as { id: string }).id;

  await audit({
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    action: "catalog_product.created",
    resourceType: "catalog_products",
    resourceId: produtoId,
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
      resourceId: produtoId,
      requestId,
    });
  }

  return ok(data, { requestId, status: 201 });
}
