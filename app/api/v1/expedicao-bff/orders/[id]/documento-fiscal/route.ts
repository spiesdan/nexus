/**
 * GET /api/v1/expedicao-bff/orders/:id/documento-fiscal — documento fiscal do
 * pedido por rota autenticada same-origin do BFF (AD-P4.1-06), nunca URL
 * pública/permanente no DOM.
 *
 * Lookup pela org da sessão (pedido/nota de outra org → 404 uniforme), XML
 * obrigatório (422 se ausente) e DANFE derivado no sidecar fiscal; o PDF é
 * apenas repassado com `no-store`, sem gravar arquivo. Erro do sidecar vira
 * 422/503 sem vazar segredo.
 */
import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { NO_STORE } from "@/lib/expedicao-bff/console-auth";
import {
  buscarLogoDocumentoFiscalP4,
  buscarNotaParaDocumentoFiscalP4,
} from "@/lib/expedicao-bff/p4-1-f2-pedido";
import { responderErroP4_1 } from "@/lib/expedicao-bff/p4-1-erros";
import { autenticarConsoleComPapel } from "@/lib/expedicao-bff/p4-1-http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Params): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsoleComPapel(req, {
    requestId,
    acao: "ler",
    escopo: "expedicao:read",
    mensagemNegado: "Leitura do documento fiscal exige perfil de leitura.",
  });
  if (!auth.ok) return auth.response;
  const { id } = await params;

  let nota: Awaited<ReturnType<typeof buscarNotaParaDocumentoFiscalP4>>;
  try {
    nota = await buscarNotaParaDocumentoFiscalP4({
      organizationId: auth.sessao.organizationId,
      orderId: id,
    });
  } catch (erro) {
    return responderErroP4_1(erro, requestId, {
      mensagemIndisponivel: "Documento fiscal indisponível.",
    });
  }

  const baseBruta = process.env.FISCAL_SIDECAR_URL?.trim() ?? "";
  const segredo = process.env.FISCAL_SIDECAR_SECRET?.trim() ?? "";
  let base: string | null = null;
  if (baseBruta) {
    try {
      const u = new URL(baseBruta);
      const httpsOk = u.protocol === "https:";
      const devHttpOk = u.protocol === "http:" && process.env.NODE_ENV !== "production";
      if (httpsOk || devHttpOk) base = baseBruta.replace(/\/$/, "");
    } catch {
      base = null;
    }
  }
  if (!base || !segredo) {
    return fail(
      "validation_failed",
      "DANFE indisponível: sidecar fiscal não configurado.",
      422,
      { requestId, headers: NO_STORE },
    );
  }

  const controle = new AbortController();
  const limite = setTimeout(() => controle.abort(), 30_000);
  try {
    const logoBase64 = await buscarLogoDocumentoFiscalP4({
      organizationId: auth.sessao.organizationId,
      sinal: controle.signal,
    });
    const res = await fetch(`${base}/danfe`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Fiscal-Secret": segredo },
      body: JSON.stringify({ xml: nota.xml, ...(logoBase64 ? { logo_base64: logoBase64 } : {}) }),
      signal: controle.signal,
    });
    const corpo = (await res.json().catch(() => null)) as {
      ok: boolean;
      pdf_base64?: string;
      mensagem?: string;
    } | null;
    if (!corpo?.ok || !corpo.pdf_base64) {
      const mensagemBruta = typeof corpo?.mensagem === "string" ? corpo.mensagem.trim() : "";
      const mensagemSegura =
        mensagemBruta.length > 0 && !mensagemBruta.includes(segredo)
          ? mensagemBruta.slice(0, 200)
          : "DANFE indisponível.";
      return fail("validation_failed", mensagemSegura, 422, {
        requestId,
        headers: NO_STORE,
      });
    }
    const pdf = Buffer.from(corpo.pdf_base64, "base64");
    const nome = `danfe-${nota.serie}-${nota.numero ?? "s-numero"}.pdf`.replace(
      /[^A-Za-z0-9._-]/g,
      "-",
    );
    return new NextResponse(new Uint8Array(pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${nome}"`,
        "Cache-Control": "no-store",
        "X-Request-Id": requestId,
      },
    });
  } catch {
    return fail("unavailable", "Sidecar fiscal inalcançável.", 503, {
      requestId,
      headers: NO_STORE,
    });
  } finally {
    clearTimeout(limite);
  }
}
