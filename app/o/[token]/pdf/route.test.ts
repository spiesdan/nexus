/**
 * O PDF PÚBLICO DO ORÇAMENTO — só com o token assinado.
 *
 * O link que o cliente recebe no WhatsApp abre a página /o/<token>; o botão
 * "Ver PDF" usa esta rota. Token inválido/vencido responde 404 sem gerar PDF.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { resolverSegmentoDoOrcamento } from "@/lib/comercial/orcamento-codigo-db";
import { gerarOrcamentoPdf } from "@/lib/comercial/orcamento-pdf";
import { createAdminClient } from "@/lib/supabase/admin";

vi.mock("@/lib/comercial/orcamento-codigo-db", () => ({ resolverSegmentoDoOrcamento: vi.fn() }));
vi.mock("@/lib/comercial/orcamento-pdf", () => ({ gerarOrcamentoPdf: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

const ORG = "22222222-2222-4222-8222-222222222222";
const PEDIDO = "33333333-3333-4333-8333-333333333333";

function chamar(token = "tok", query = "") {
  return import("@/app/o/[token]/pdf/route").then(({ GET }) =>
    GET(new NextRequest(`http://x/o/${token}/pdf${query}`), {
      params: Promise.resolve({ token }),
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(createAdminClient).mockReturnValue({} as never);
  vi.mocked(resolverSegmentoDoOrcamento).mockResolvedValue({
    orderId: PEDIDO,
    orgId: ORG,
    expiraEm: 9_999_999_999,
  } as never);
  vi.mocked(gerarOrcamentoPdf).mockResolvedValue({
    pdf: Buffer.from("%PDF-orcamento"),
    numero: 10,
    nomeEmpresa: "Bill Comercio",
  });
});

describe("GET /o/[token]/pdf", () => {
  it("token válido devolve o PDF inline com o nome do orçamento", async () => {
    const res = await chamar();
    const bytes = Buffer.from(await res.arrayBuffer());

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("content-disposition")).toContain('filename="orcamento-10.pdf"');
    expect(res.headers.get("content-disposition")).toContain("inline");
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
    expect(bytes.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect(gerarOrcamentoPdf).toHaveBeenCalledWith(expect.anything(), ORG, PEDIDO);
  });

  it("aceita o segmento v1 antigo pelo mesmo resolvedor", async () => {
    const res = await chamar("v1.eyJvIjoieCJ9.assinatura");
    expect(res.status).toBe(200);
    expect(resolverSegmentoDoOrcamento).toHaveBeenCalledWith(
      expect.anything(),
      "v1.eyJvIjoieCJ9.assinatura",
    );
  });

  it("?baixar=1 vira attachment", async () => {
    const res = await chamar("tok", "?baixar=1");
    expect(res.headers.get("content-disposition")).toContain("attachment");
  });

  it("token inválido/vencido é 404 sem gerar PDF", async () => {
    vi.mocked(resolverSegmentoDoOrcamento).mockResolvedValue(null);
    const res = await chamar("vencido");

    expect(res.status).toBe(404);
    expect(gerarOrcamentoPdf).not.toHaveBeenCalled();
  });
});
