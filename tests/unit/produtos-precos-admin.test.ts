/**
 * Edição do catálogo (produtos, preços, fotos, categorias e tabelas de preço)
 * é `admin` ou acima (mais platform admin). O manager — que antes editava —
 * agora recebe 403 nas rotas de escrita; leitura (`GET`) segue `viewer`.
 *
 * O dublê de `requireRole` aplica a mesma regra do helper real: rank mínimo e
 * bypass de platform admin só com `allowPlatformAdmin: true`. Sem isso, um
 * teste que só mocka `ok: true` não provaria a mudança de gate.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { ROLE_RANK, type AuthUser, type Role } from "@/lib/auth/types";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

import { audit } from "@/lib/audit";
import { GET as getProducts, POST as postProduct } from "@/app/api/v1/products/route";
import {
  DELETE as deleteProduct,
  PATCH as patchProduct,
} from "@/app/api/v1/products/[id]/route";
import { POST as postProductImage } from "@/app/api/v1/products/[id]/images/route";
import { DELETE as deleteProductImage } from "@/app/api/v1/products/[id]/images/[imageId]/route";
import { GET as getProductImages } from "@/app/api/v1/products/[id]/images/route";
import {
  GET as getImport,
  POST as postImport,
} from "@/app/api/v1/products/import/route";
import { POST as postNcmCompletar } from "@/app/api/v1/products/ncm-completar/route";
import {
  GET as getPriceTables,
  POST as postPriceTable,
} from "@/app/api/v1/price-tables/route";
import {
  GET as getPriceTable,
  PATCH as patchPriceTable,
} from "@/app/api/v1/price-tables/[id]/route";
import { PUT as putPriceTableItems } from "@/app/api/v1/price-tables/[id]/items/route";
import {
  GET as getCategories,
  POST as postCategory,
} from "@/app/api/v1/categories/route";
import {
  DELETE as deleteCategory,
  GET as getCategory,
  PATCH as patchCategory,
} from "@/app/api/v1/categories/[id]/route";

const ORG = "11111111-1111-4111-8111-111111111111";
const USUARIO = "22222222-2222-4222-8222-222222222222";

let papel: Role = "admin";
let plataforma = false;

function linhaFake(
  tabela: string,
  op: string,
  payload: unknown,
): Record<string, unknown> | null {
  const ids: Record<string, string> = {
    catalog_products: "prod-1",
    product_images: "foto-1",
    price_tables: "tabela-1",
    price_table_items: "item-1",
    product_categories: "categoria-1",
  };
  const id = ids[tabela] ?? "id-1";
  if (op === "delete") return { id };
  if (op === "insert" || op === "update") {
    return {
      id,
      created_at: "2026-12-16T12:00:00.000Z",
      updated_at: "2026-12-16T12:00:00.000Z",
      ...(payload as Record<string, unknown>),
    };
  }
  switch (tabela) {
    case "catalog_products":
      return { id: "prod-1" };
    case "product_images":
      return {
        id: "foto-1",
        storage_path: "https://cdn.test/foto.jpg",
        posicao: 0,
      };
    case "price_tables":
      return {
        id: "tabela-1",
        nome: "Tabela",
        desconto_pct: 0,
        padrao: false,
        ativo: true,
        updated_at: "2026-12-16T12:00:00.000Z",
      };
    case "product_categories":
      return {
        id: "categoria-1",
        parent_id: null,
        nome: "Categoria",
        posicao: 0,
        ativo: true,
        updated_at: "2026-12-16T12:00:00.000Z",
      };
    default:
      return { id };
  }
}

function cadeiaFake(tabela: string) {
  const estado = { tabela, op: "select", payload: null as unknown };
  const q: Record<string, unknown> = {};
  q.select = () => q;
  q.eq = () => q;
  q.neq = () => q;
  q.in = () => q;
  q.or = () => q;
  q.order = () => q;
  q.limit = () => q;
  q.lte = () => q;
  q.insert = (valor: unknown) => {
    estado.op = "insert";
    estado.payload = valor;
    return q;
  };
  q.update = (valor: unknown) => {
    estado.op = "update";
    estado.payload = valor;
    return q;
  };
  q.upsert = (valor: unknown) => {
    estado.op = "upsert";
    estado.payload = valor;
    return q;
  };
  q.delete = () => {
    estado.op = "delete";
    return q;
  };
  q.maybeSingle = async () => ({
    data: linhaFake(estado.tabela, estado.op, estado.payload),
    error: null,
  });
  q.single = async () => ({
    data: linhaFake(estado.tabela, estado.op, estado.payload),
    error: null,
  });
  q.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
    Promise.resolve({ data: [], error: null, count: 0 }).then(resolve, reject);
  return q;
}

function pedidoJson(caminho: string, metodo: string, body?: unknown): NextRequest {
  return new NextRequest(`http://x${caminho}`, {
    method: metodo,
    headers: { "content-type": "application/json" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

function pedidoComForm(form: FormData): NextRequest {
  // jsdom FormData não passa pelo construtor do NextRequest; a rota só chama
  // `formData()` mesmo, então o duplo com esse único método é fiel ao contrato.
  return { formData: async () => form } as unknown as NextRequest;
}

function formComArquivo(nome: string, conteudo: BlobPart, tipo: string): FormData {
  const form = new FormData();
  form.append("file", new File([conteudo], nome, { type: tipo }));
  return form;
}

function ctx<T extends Record<string, string>>(params: T) {
  return { params: Promise.resolve(params) };
}

let dirFotos = "";
let dirFotosAnterior: string | undefined;

beforeAll(() => {
  dirFotos = mkdtempSync(join(tmpdir(), "nexus-produtos-admin-"));
  dirFotosAnterior = process.env.PRODUCT_IMAGES_DIR;
  process.env.PRODUCT_IMAGES_DIR = dirFotos;
});

afterAll(() => {
  if (dirFotosAnterior === undefined) delete process.env.PRODUCT_IMAGES_DIR;
  else process.env.PRODUCT_IMAGES_DIR = dirFotosAnterior;
  rmSync(dirFotos, { recursive: true, force: true });
});

beforeEach(() => {
  vi.clearAllMocks();
  papel = "admin";
  plataforma = false;
  const fake = {
    from: (tabela: string) => cadeiaFake(tabela),
    storage: { from: () => ({ remove: async () => ({ data: null, error: null }) }) },
  };
  vi.mocked(createClient).mockResolvedValue(fake as never);
  vi.mocked(createAdminClient).mockReturnValue(fake as never);
  vi.mocked(audit).mockResolvedValue(undefined as never);
  vi.mocked(requireRole).mockImplementation(async (min, opts) => {
    const cfg = opts ?? {};
    const bypassPlataforma = cfg.allowPlatformAdmin === true && plataforma;
    if (!bypassPlataforma && ROLE_RANK[papel] < ROLE_RANK[min]) {
      return {
        ok: false as const,
        response: fail("forbidden_role", `Permissão insuficiente. Requer role >= ${min}.`, 403, {
          requestId: cfg.requestId,
        }),
      };
    }
    return {
      ok: true as const,
      user: { id: USUARIO, is_platform_admin: plataforma } as AuthUser,
      org: { orgId: ORG, name: "Org", role: papel },
    };
  });
});

type CasoDeEscrita = {
  nome: string;
  sucesso: number;
  audita?: boolean;
  chamar: () => Promise<Response>;
};

const casosDeEscrita: CasoDeEscrita[] = [
  {
    nome: "POST /products",
    sucesso: 201,
    chamar: () =>
      postProduct(
        pedidoJson("/api/v1/products", "POST", {
          codigo: "P1",
          nome: "Produto Um",
          preco_cents: 1000,
        }),
      ),
  },
  {
    nome: "PATCH /products/[id]",
    sucesso: 200,
    chamar: () =>
      patchProduct(
        pedidoJson("/api/v1/products/prod-1", "PATCH", { nome: "Produto Dois" }),
        ctx({ id: "prod-1" }),
      ),
  },
  {
    nome: "DELETE /products/[id]",
    sucesso: 200,
    chamar: () =>
      deleteProduct(
        pedidoJson("/api/v1/products/prod-1", "DELETE"),
        ctx({ id: "prod-1" }),
      ),
  },
  {
    nome: "POST /products/[id]/images",
    sucesso: 201,
    chamar: () =>
      postProductImage(
        pedidoComForm(
          formComArquivo(
            "foto.jpg",
            new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
            "image/jpeg",
          ),
        ),
        ctx({ id: "prod-1" }),
      ),
  },
  {
    nome: "DELETE /products/[id]/images/[imageId]",
    sucesso: 200,
    chamar: () =>
      deleteProductImage(
        pedidoJson("/api/v1/products/prod-1/images/foto-1", "DELETE"),
        ctx({ id: "prod-1", imageId: "foto-1" }),
      ),
  },
  {
    nome: "POST /products/import",
    sucesso: 200,
    // Planilha só com cabeçalho retorna cedo, antes do audit do lote.
    audita: false,
    chamar: () =>
      postImport(
        pedidoComForm(formComArquivo("produtos.csv", "nome,preco\n", "text/csv")),
      ),
  },
  {
    nome: "GET /products/import",
    sucesso: 200,
    audita: false,
    chamar: () => getImport(),
  },
  {
    nome: "POST /price-tables",
    sucesso: 201,
    chamar: () =>
      postPriceTable(
        pedidoJson("/api/v1/price-tables", "POST", { nome: "Tabela Um" }),
      ),
  },
  {
    nome: "PATCH /price-tables/[id]",
    sucesso: 200,
    chamar: () =>
      patchPriceTable(
        pedidoJson("/api/v1/price-tables/tabela-1", "PATCH", { nome: "Tabela Dois" }),
        ctx({ id: "tabela-1" }),
      ),
  },
  {
    nome: "PUT /price-tables/[id]/items",
    sucesso: 200,
    chamar: () =>
      putPriceTableItems(
        pedidoJson("/api/v1/price-tables/tabela-1/items", "PUT", { itens: [] }),
        ctx({ id: "tabela-1" }),
      ),
  },
  {
    nome: "POST /categories",
    sucesso: 201,
    chamar: () =>
      postCategory(pedidoJson("/api/v1/categories", "POST", { nome: "Categoria Um" })),
  },
  {
    nome: "PATCH /categories/[id]",
    sucesso: 200,
    chamar: () =>
      patchCategory(
        pedidoJson("/api/v1/categories/categoria-1", "PATCH", { nome: "Categoria Dois" }),
        ctx({ id: "categoria-1" }),
      ),
  },
  {
    nome: "DELETE /categories/[id]",
    sucesso: 200,
    chamar: () =>
      deleteCategory(
        pedidoJson("/api/v1/categories/categoria-1", "DELETE"),
        ctx({ id: "categoria-1" }),
      ),
  },
];

describe("rotas de escrita do catálogo", () => {
  it.each(casosDeEscrita)("$nome: manager recebe 403 sem tocar o banco", async ({ chamar }) => {
    papel = "manager";
    plataforma = false;

    const res = await chamar();

    expect(res.status).toBe(403);
    const corpo = (await res.json()) as { error: { code: string } };
    expect(corpo.error.code).toBe("forbidden_role");
    expect(createClient).not.toHaveBeenCalled();
    expect(createAdminClient).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("POST /products/ncm-completar: manager recebe 403 sem tocar o banco", async () => {
    papel = "manager";
    plataforma = false;

    const res = await postNcmCompletar(
      pedidoJson("/api/v1/products/ncm-completar", "POST"),
    );

    expect(res.status).toBe(403);
    expect(createClient).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it.each([
    ["admin", "admin", false] as const,
    ["platform admin sem papel admin no tenant", "viewer", true] as const,
  ])("%s: escrita passa e respeita o teto de papel", async (_rotulo, role, isPlat) => {
    for (const caso of casosDeEscrita) {
      vi.clearAllMocks();
      papel = role;
      plataforma = isPlat;

      const res = await caso.chamar();

      expect(res.status, `${caso.nome}`).toBe(caso.sucesso);
      expect(requireRole, `${caso.nome}`).toHaveBeenCalledWith(
        "admin",
        expect.objectContaining({ allowPlatformAdmin: true }),
      );
      if (caso.audita !== false) {
        expect(audit, `${caso.nome}`).toHaveBeenCalled();
      }
    }
  });
});

const casosDeLeitura: Array<{ nome: string; chamar: () => Promise<Response> }> = [
  {
    nome: "GET /products",
    chamar: () => getProducts(pedidoJson("/api/v1/products", "GET")),
  },
  {
    nome: "GET /products/[id]/images",
    chamar: () =>
      getProductImages(
        pedidoJson("/api/v1/products/prod-1/images", "GET"),
        ctx({ id: "prod-1" }),
      ),
  },
  {
    nome: "GET /price-tables",
    chamar: () => getPriceTables(pedidoJson("/api/v1/price-tables", "GET")),
  },
  {
    nome: "GET /price-tables/[id]",
    chamar: () =>
      getPriceTable(
        pedidoJson("/api/v1/price-tables/tabela-1", "GET"),
        ctx({ id: "tabela-1" }),
      ),
  },
  {
    nome: "GET /categories",
    chamar: () => getCategories(pedidoJson("/api/v1/categories", "GET")),
  },
  {
    nome: "GET /categories/[id]",
    chamar: () =>
      getCategory(
        pedidoJson("/api/v1/categories/categoria-1", "GET"),
        ctx({ id: "categoria-1" }),
      ),
  },
];

describe("leitura do catálogo segue viewer", () => {
  it.each(casosDeLeitura)("$nome: viewer recebe 200", async ({ chamar }) => {
    papel = "viewer";
    plataforma = false;

    const res = await chamar();

    expect(res.status).toBe(200);
    expect(requireRole).toHaveBeenCalledWith("viewer", expect.anything());
  });
});
