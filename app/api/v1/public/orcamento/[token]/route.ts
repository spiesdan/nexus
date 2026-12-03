import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { limitarOrcamentoPublico, registrarCodigoInvalido } from "@/lib/comercial/orcamento-limite";
import {
  ehTokenV1,
  pepperDoOrcamentoInvalido,
  segredoInternoCurto,
} from "@/lib/comercial/pepper-config";
import {
  aprovarOrcamentoPublico,
  carregarOrcamentoPublico,
} from "@/lib/comercial/orcamento-publico";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * A SUPERFÍCIE PÚBLICA DO ORÇAMENTO — sem cookie, a identidade é a assinatura.
 *
 * Autenticação aqui é o TOKEN assinado (v1) ou o CÓDIGO CURTO (`/o/<12>`), que
 * provam pedido + organização. É por isso que a rota está em `PUBLIC_PATHS`: o
 * `proxy` deixa passar, e quem barra o resto é a verificação da assinatura.
 *
 * ═══ POR QUE O RATE LIMIT MORA AQUI, E NÃO SÓ NO PROXY ═══
 *
 * O proxy protege o prefixo `/o/`; esta rota vive em `/api/v1/public/...` e
 * ficou de fora. Como o PR do link curto passou a aceitar o código de 12 chars
 * também aqui (mesmo loader), sem limite esta seria a porta de enumeração do
 * espaço de 60 bits — a página e o PDF são barrados, esta API não. O balde é o
 * mesmo da página (`limitarOrcamentoPublico`/`registrarCodigoInvalido`): 30/min
 * por IP, 5.000/min global e o bloqueio de 15 min depois de 10 inválidos.
 *
 * O approve também conta: o botão da página chama este POST, e o parecer de
 * segurança pediu que a aprovação entrasse no mesmo balde — sem isso o POST
 * teria o teto da página, mas não o bloqueio.
 *
 * `Cache-Control: no-store` e `Referrer-Policy: no-referrer` em TODAS as
 * respostas (inclusive erro): o JSON tem nome/itens/preços e a URL é o bearer.
 *
 * O `organization_id` de toda query sai da CARGA ASSINADA, nunca do body nem do
 * path — é a mesma regra do service role em qualquer rota deste repositório.
 */
const CABECALHOS_PUBLICOS = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
} as const;

/** Config que impede a chave de entrar em HMAC (pepper explícito curto). */
function pepperIndisponivel(requestId: string): Response {
  return fail(
    "unavailable",
    "O link público do orçamento está temporariamente indisponível.",
    503,
    {
      requestId,
      headers: CABECALHOS_PUBLICOS,
    },
  );
}

function barradoPorLimite(requestId: string, segundos: number): Response {
  return fail("rate_limited", "Muitas tentativas. Tente em alguns minutos.", 429, {
    requestId,
    headers: { ...CABECALHOS_PUBLICOS, "Retry-After": String(segundos) },
  });
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ token: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const { token } = await params;

  if (pepperDoOrcamentoInvalido() || (ehTokenV1(token) && segredoInternoCurto())) {
    return pepperIndisponivel(requestId);
  }

  const espera = await limitarOrcamentoPublico(req.headers, "pagina");
  if (espera !== null) return barradoPorLimite(requestId, espera);

  const admin = createAdminClient();
  const orcamento = await carregarOrcamentoPublico(admin, token);
  if (!orcamento) {
    await registrarCodigoInvalido(req.headers);
    return fail("not_found", "Link inválido ou vencido.", 404, {
      requestId,
      headers: CABECALHOS_PUBLICOS,
    });
  }
  return ok(orcamento, { requestId, headers: CABECALHOS_PUBLICOS });
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ token: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const { token } = await params;

  if (pepperDoOrcamentoInvalido() || (ehTokenV1(token) && segredoInternoCurto())) {
    return pepperIndisponivel(requestId);
  }

  const espera = await limitarOrcamentoPublico(req.headers, "pagina");
  if (espera !== null) return barradoPorLimite(requestId, espera);

  const corpo = (await req.json().catch(() => null)) as { acao?: unknown } | null;
  if (!corpo || corpo.acao !== "aprovar") {
    return fail("validation_failed", "Ação inválida.", 422, {
      requestId,
      headers: CABECALHOS_PUBLICOS,
    });
  }

  const admin = createAdminClient();
  const resultado = await aprovarOrcamentoPublico(admin, { token, requestId });

  if (!resultado.ok) {
    switch (resultado.motivo) {
      case "cancelado":
        return fail("conflict", "Este pedido foi cancelado.", 409, {
          requestId,
          headers: CABECALHOS_PUBLICOS,
        });
      case "link_invalido":
        await registrarCodigoInvalido(req.headers);
        return fail("not_found", "Link inválido ou vencido.", 404, {
          requestId,
          headers: CABECALHOS_PUBLICOS,
        });
      default:
        return fail("not_found", "Orçamento não encontrado.", 404, {
          requestId,
          headers: CABECALHOS_PUBLICOS,
        });
    }
  }

  return ok(
    {
      aprovado: !resultado.aguardandoGerente,
      ja_aprovado: resultado.jaAprovado,
      aguardando_aprovacao: resultado.aguardandoGerente,
    },
    { requestId, headers: CABECALHOS_PUBLICOS },
  );
}
