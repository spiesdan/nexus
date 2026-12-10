/**
 * GET|PATCH /api/v1/settings/relatorio-diario — a porta do relatório das 18:00.
 *
 * O motor existe desde o #1199 e o cron lê `settings.relatorio_diario.ativo`;
 * até esta rota, NENHUMA organização tinha a chave (o envio estava instalado e
 * sem forma de ligar). Esta é a superfície que faltava: quem recebe, como é
 * chamado e se o relatório está ligado.
 *
 * Gate: admin. Não é preferência de exibição: o telefone é do dono e a chave
 * decide para onde sai o faturamento do dia. GET também é admin — mesma tela,
 * mesmo dado, e não há razão para um atendente ler o celular do dono.
 *
 * PATCH é parcial: aceita `{ ativo?, telefone?, nome? }` e campo ausente
 * preserva o que está salvo. Desligar ou renomear não exige redigitar o
 * celular; ligar sem telefone salvo nem enviado é 409, porque o motor não tem
 * para onde mandar. Corpo vazio é 400 e não toca no banco.
 *
 * A ESCRITA EM `organizations` VAI PELO ADMIN CLIENT pelo mesmo motivo
 * documentado em `app/api/v1/settings/routing/route.ts`: a única policy de
 * escrita da tabela é `orgs_write_platform_admin`, e o client de sessão casa
 * ZERO linhas devolvendo sucesso — a tela diria "salvo" e nada seria gravado.
 * O gate continua sendo o `requireRole` acima e o filtro por `organization_id`
 * é explícito.
 *
 * Desligar (`ativo: false`) NÃO apaga nada além da chave: `daily_report_sends`
 * é histórico de envio e fica intacto; telefone e nome continuam salvos para
 * religar sem redigitar.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { ApiError } from "@/lib/api/types";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { estadoParaTela, lerEstadoDoRelatorio, mesclarRelatorioNosSettings, resolverProximoEstado } from "@/lib/relatorios/config";
import { relatorioDiarioPatchSchema, validateRequest } from "@/lib/schemas";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "settings_relatorio_diario" });
  if (!authz.ok) return authz.response;
  const { org: activeOrg } = authz;

  const supabase = await createClient();
  const { data: orgRow, error } = await supabase
    .from("organizations")
    .select("settings")
    .eq("id", activeOrg.orgId)
    .maybeSingle();
  if (error) return fail("internal_error", error.message, 500, { requestId });

  return ok(estadoParaTela(lerEstadoDoRelatorio(orgRow?.settings)), { requestId });
}

export async function PATCH(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "settings_relatorio_diario" });
  if (!authz.ok) return authz.response;
  const { user: authUser, org: activeOrg } = authz;

  let input;
  try {
    input = await validateRequest(relatorioDiarioPatchSchema, req);
  } catch (err) {
    if (err instanceof ApiError) {
      return fail(err.code, err.message, err.status, {
        details: err.details as Record<string, unknown> | undefined,
        requestId,
      });
    }
    return fail("internal_error", "Erro interno.", 500, { requestId });
  }

  // Corpo vazio não é "salve o que já está lá": é pedido sem conteúdo. 400 e
  // nenhuma leitura, para não confundir a tela com um sucesso que não mudou nada.
  if (input.ativo === undefined && input.telefone === undefined && input.nome === undefined) {
    return fail(
      "invalid_request",
      "Nada a alterar: envie ao menos um de ativo, telefone ou nome.",
      400,
      { requestId },
    );
  }

  const supabase = createAdminClient();
  const { data: orgRow, error: readErr } = await supabase
    .from("organizations")
    .select("settings")
    .eq("id", activeOrg.orgId)
    .maybeSingle();
  // Leitura que falhou não pode virar escrita: sem o settings atual, o merge
  // gravaria só a chave do relatório e apagaria as demais. Erro explícito.
  if (readErr) return fail("internal_error", readErr.message, 500, { requestId });
  if (!orgRow) return fail("not_found", "Organização não encontrada.", 404, { requestId });

  const proximo = resolverProximoEstado(lerEstadoDoRelatorio(orgRow.settings), input);

  // Ligar sem telefone não é erro de validação (o corpo pode estar correto: só
  // `{ ativo: true }`): é conflito com o estado salvo. 409 para a tela abrir o
  // formulário em vez de mostrar "corpo inválido".
  if (proximo.ativo && !proximo.telefone) {
    return fail(
      "relatorio_diario_sem_telefone",
      "Ligue o relatório depois de informar o telefone de quem recebe.",
      409,
      { requestId },
    );
  }

  const nextSettings = mesclarRelatorioNosSettings(orgRow.settings, proximo);
  const { error: updErr } = await supabase
    .from("organizations")
    .update({ settings: nextSettings })
    .eq("id", activeOrg.orgId);
  if (updErr) return fail("internal_error", updErr.message, 500, { requestId });

  void audit({
    action: "relatorio_diario.config_changed",
    actorUserId: authUser.id,
    organizationId: activeOrg.orgId,
    resourceType: "organization",
    resourceId: activeOrg.orgId,
    requestId,
    // O telefone NÃO entra no audit: a trilha registra a decisão (ligou,
    // desligou, para quem pelo nome), não o celular do dono. Ver a regra de
    // PII em `AGENTS.md` — log não guarda telefone.
    metadata: { ativo: proximo.ativo, nome: proximo.nome },
  });

  return ok(estadoParaTela(lerEstadoDoRelatorio(nextSettings)), { requestId });
}
