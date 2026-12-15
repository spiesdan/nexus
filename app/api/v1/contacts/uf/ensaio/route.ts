/**
 * POST /api/v1/contacts/uf/ensaio — ensaio a seco da correção de UF.
 *
 * Read-only: varre a base inteira da organização por keyset, procura as provas
 * (IBGE e ViaCEP só para homônimo com CEP e sem nota) e devolve resumo, itens
 * e hash do plano. Nada é escrito. O mesmo hash é o que a rota de correção
 * exige de volta; duas rodadas com a mesma entrada devolvem o mesmo hash.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { montarPlanoDaOrganizacao } from "@/lib/contacts/correcao-uf-execucao";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export async function POST(_req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "contacts" });
  if (!authz.ok) return authz.response;

  try {
    const admin = createAdminClient();
    const r = await montarPlanoDaOrganizacao(admin, authz.org.orgId);
    return ok(
      {
        hash: r.hash,
        resumo: r.resumo,
        itens: r.plano.itens,
        total_contatos: r.quantidadeContatos,
        gerado_em: new Date().toISOString(),
      },
      { requestId },
    );
  } catch (err) {
    logger.error("[contacts.uf.ensaio] falhou", {
      requestId,
      erro: err instanceof Error ? err.message : String(err),
    });
    return fail("internal_error", "Não foi possível montar o ensaio da correção de UF.", 500, {
      requestId,
    });
  }
}
