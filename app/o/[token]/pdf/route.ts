import { NextResponse, type NextRequest } from "next/server";

import { resolverSegmentoDoOrcamento } from "@/lib/comercial/orcamento-codigo-db";
import { registrarCodigoInvalido } from "@/lib/comercial/orcamento-limite";
import { gerarOrcamentoPdf } from "@/lib/comercial/orcamento-pdf";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * O PDF PÚBLICO DO ORÇAMENTO — a mesma credencial do link (`/o/<token>`).
 *
 * O token assinado identifica pedido + organização; não há id solto na URL.
 * A leitura é service role porque o cliente não tem sessão, mas TODA query do
 * gerador sai do par (org, pedido) que veio da assinatura.
 *
 * `?baixar=1` vira attachment; sem o parâmetro, abre inline no visualizador do
 * celular. Token inválido/vencido responde 404 sem gerar PDF.
 */
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ token: string }> };

export async function GET(req: NextRequest, { params }: Params): Promise<Response> {
  const { token } = await params;
  const admin = createAdminClient();
  const carga = await resolverSegmentoDoOrcamento(admin, token);
  if (!carga) {
    await registrarCodigoInvalido(req.headers);
    return new NextResponse("Link inválido ou vencido", { status: 404 });
  }

  const gerado = await gerarOrcamentoPdf(admin, carga.orgId, carga.orderId);
  if (!gerado) {
    await registrarCodigoInvalido(req.headers);
    return new NextResponse("Link inválido ou vencido", { status: 404 });
  }

  const baixar = req.nextUrl.searchParams.get("baixar") === "1";
  return new NextResponse(new Uint8Array(gerado.pdf), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${
        baixar ? "attachment" : "inline"
      }; filename="orcamento-${gerado.numero}.pdf"`,
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex",
    },
  });
}
