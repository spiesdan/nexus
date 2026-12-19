/**
 * POST /api/v1/indicadores/perguntar — perguntas sobre indicadores (O-08 /
 * Plano 05), por CATÁLOGO FECHADO de métricas.
 *
 * A rota NÃO chama modelo nem provedor de IA: classifica a pergunta contra
 * `lib/indicadores/catalogo.ts` e calcula tudo no servidor a partir de
 * `agregadosDoMes` (mesma fonte do painel). Fora do catálogo responde "não
 * sei"; nunca estima. O texto da pergunta NÃO vai para log — só hash +
 * metadados (P-3). Sem escrita, sem persistência nova.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { registrarConsultaIA } from "@/lib/ai/log-de-consulta";
import { requireRole } from "@/lib/auth/require-role";
import { agregadosDoMes } from "@/lib/comercial/contexto-indicadores";
import { fusoDaOrganizacaoNoBanco } from "@/lib/comercial/fuso-da-organizacao";
import { diaNoFuso } from "@/lib/comercial/inteligencia";
import { deslocarMes, mesAtualNoFuso } from "@/lib/comercial/visao-do-mes";
import { carregarFlagsIaFase1 } from "@/lib/ia-fase1/flags";
import { responderPerguntaDoCatalogo } from "@/lib/indicadores/catalogo";
import { nomesDosAtendentes } from "@/lib/users/nome-do-atendente";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const ANO_MES = /^[0-9]{4}-(0[1-9]|1[0-2])$/;

const perguntaSchema = z.object({
  pergunta: z.string().trim().min(2, "pergunte com ao menos 2 letras").max(500),
  ano_mes: z.string().regex(ANO_MES, "ano_mes usa YYYY-MM").optional(),
});

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "commercial_orders" });
  if (!authz.ok) return authz.response;

  const parsed = perguntaSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", "Dados inválidos.", 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }

  const supabase = await createClient();
  const flags = await carregarFlagsIaFase1(supabase, authz.org.orgId);
  if (!flags.o08) {
    return fail("forbidden", "Perguntas sobre indicadores desligadas para esta organização.", 403, { requestId });
  }
  const fuso = await fusoDaOrganizacaoNoBanco(supabase, authz.org.orgId);
  const agoraMs = Date.now();
  const mes = parsed.data.ano_mes ?? mesAtualNoFuso(fuso, agoraMs);
  const hoje = diaNoFuso(new Date(agoraMs).toISOString(), fuso);

  let agregados;
  try {
    const r = await agregadosDoMes({
      supabase,
      orgId: authz.org.orgId,
      mes,
      fuso,
      hoje,
      inicioJanela: `${deslocarMes(mes, -13)}-01`,
    });
    agregados = r.agregados;
  } catch {
    return fail("internal_error", "Não consegui calcular os indicadores agora.", 500, { requestId });
  }

  const idsDosVendedores = agregados.ranking
    .map((r) => r.vendedorId)
    .filter((id) => id !== "sem_vendedor");
  const nomesDosVendedores = await nomesDosAtendentes(idsDosVendedores);

  const resposta = responderPerguntaDoCatalogo(parsed.data.pergunta, {
    agregados,
    nomesDosVendedores,
  });

  // Telemetria sem PII: hash HMAC da pergunta + metadados whitelisted.
  registrarConsultaIA({
    texto: parsed.data.pergunta,
    organizationId: authz.org.orgId,
    userId: authz.user.id,
    role: authz.org.role,
    feature: "o08",
    filtros: {
      status: resposta.status,
      ...(resposta.metrica ? { recurso: resposta.metrica.id } : {}),
    },
    resultCount: resposta.grafico?.dados.length ?? 0,
  });

  return ok(resposta, { requestId });
}
