/**
 * A PORTA DO RELATÓRIO DAS 18:00 — contrato e merge.
 *
 * O #1199 entregou o motor e o cron; esta rota é o que faltava para uma
 * organização LIGAR o envio. O risco aqui não é o envio em si (ele já tem
 * testes), é a escrita no jsonb `organizations.settings`: trocar o objeto
 * inteiro apagaria branding, routing, fiscal e o que mais mora ali.
 *
 * PATCH é parcial (decisão do CTO com a tela do #1213): a tela manda só o que
 * mudou. Desligar ou renomear sem redigitar o celular é o caso comum; ligar
 * sem telefone salvo nem enviado é 409, porque o motor não tem para onde mandar.
 *
 * O que se mede:
 *   1. leitura de settings sem a chave, com a chave e com lixo;
 *   2. merge em dois níveis (só `relatorio_diario` muda);
 *   3. PATCH parcial: desligar e renomear preservam o telefone; corpo vazio é 400;
 *   4. telefone aceito como se digita e gravado em E.164; inválido recusado;
 *   5. leitura que falhou é 500 SEM update (nunca gravar merge sobre o vazio);
 *   6. o que o PATCH grava e o que a tela lê saem mascarados, sem PII no audit.
 */
import { NextRequest, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { ROLE_RANK, type AuthUser, type Role } from "@/lib/auth/types";
import {
  estadoParaTela,
  lerEstadoDoRelatorio,
  mesclarRelatorioNosSettings,
  resolverProximoEstado,
} from "@/lib/relatorios/config";
import { relatorioDiarioPatchSchema } from "@/lib/schemas/relatorio-diario";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG = "22222222-2222-4222-8222-222222222222";
const ANA = "11111111-1111-4111-8111-111111111111";
const CORPO_OK = { ativo: true, telefone: "(47) 99675-1010", nome: "Ana" };
const SALVO = { ativo: true, telefone: "+5547996751010", nome: "Ana" };

function sessao(papel: Role) {
  const user: AuthUser = {
    id: ANA,
    email: "ana@example.com",
    full_name: "Ana",
    avatar_url: null,
    is_platform_admin: false,
    idioma: "pt-BR" as const,
    organizations: [{ organization_id: ORG, organization_name: "Org", role: papel }],
  };
  vi.mocked(requireRole).mockImplementation(async (min: Role) =>
    ROLE_RANK[papel] >= ROLE_RANK[min]
      ? { ok: true, user, org: { orgId: ORG, name: "Org", role: papel } }
      : { ok: false, response: new NextResponse("forbidden", { status: 403 }) },
  );
}

/** Cadeia mínima do PostgREST: select().eq().maybeSingle() e update().eq(). */
function banco(opts: {
  settings?: Record<string, unknown> | null;
  erroLeitura?: { message: string } | null;
  erroUpdate?: { message: string } | null;
}) {
  const updates: unknown[] = [];
  const cadeiaLeitura = {
    select: () => ({
      eq: () => ({
        maybeSingle: () =>
          Promise.resolve({
            data: opts.settings === null ? null : { settings: opts.settings ?? {} },
            error: opts.erroLeitura ?? null,
          }),
      }),
    }),
  };
  const cadeiaUpdate = {
    update: (valor: unknown) => {
      updates.push(valor);
      return { eq: () => Promise.resolve({ error: opts.erroUpdate ?? null }) };
    },
  };
  vi.mocked(createAdminClient).mockReturnValue({
    from: (tabela: string) => (tabela === "organizations" ? { ...cadeiaLeitura, ...cadeiaUpdate } : null),
  } as never);
  vi.mocked(createClient).mockResolvedValue({
    from: () => cadeiaLeitura,
  } as never);
  return { updates };
}

function patch(corpo: unknown): NextRequest {
  return new NextRequest("http://x/api/v1/settings/relatorio-diario", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(corpo),
  });
}

function comSalvo(estado: Record<string, unknown>, extras: Record<string, unknown> = {}) {
  return { ...extras, relatorio_diario: estado };
}

beforeEach(() => {
  vi.clearAllMocks();
  sessao("admin");
  banco({ settings: {} });
});

describe("estado salvo em settings.relatorio_diario", () => {
  it("settings sem a chave é desligado, não erro", () => {
    expect(lerEstadoDoRelatorio({ other: 1 })).toEqual({ ativo: false, telefone: null, nome: null });
    expect(lerEstadoDoRelatorio(null)).toEqual({ ativo: false, telefone: null, nome: null });
  });

  it("chave torta não vira estado: ativo só é true quando é true", () => {
    expect(
      lerEstadoDoRelatorio({ relatorio_diario: { ativo: "true", telefone: "+5547996751010" } }),
    ).toEqual({ ativo: false, telefone: "+5547996751010", nome: null });
  });

  it("merge preserva as demais chaves de settings", () => {
    const atual = { branding: { cor: "#123456" }, routing: { mode: "manual" }, outra: 7 };
    const proximo = mesclarRelatorioNosSettings(atual, SALVO);
    expect(proximo.branding).toEqual({ cor: "#123456" });
    expect(proximo.routing).toEqual({ mode: "manual" });
    expect(proximo.outra).toBe(7);
    expect(proximo.relatorio_diario).toEqual({
      ativo: true,
      telefone: "+5547996751010",
      nome: "Ana",
    });
  });
});

describe("PATCH parcial: campo ausente preserva o salvo", () => {
  it("desligar sem telefone mantém telefone e nome", () => {
    const proximo = resolverProximoEstado(SALVO, relatorioDiarioPatchSchema.parse({ ativo: false }));
    expect(proximo).toEqual({ ativo: false, telefone: "+5547996751010", nome: "Ana" });
  });

  it("renomear sem telefone mantém o número", () => {
    const proximo = resolverProximoEstado(SALVO, relatorioDiarioPatchSchema.parse({ nome: "Bia" }));
    expect(proximo).toEqual({ ativo: true, telefone: "+5547996751010", nome: "Bia" });
  });

  it("telefone novo substitui, e o resto fica", () => {
    const proximo = resolverProximoEstado(
      SALVO,
      relatorioDiarioPatchSchema.parse({ telefone: "(11) 98888-7777" }),
    );
    expect(proximo).toEqual({ ativo: true, telefone: "+5511988887777", nome: "Ana" });
  });
});

describe("schema do PATCH", () => {
  it("aceita o telefone como a pessoa digita e grava E.164 canônico", () => {
    for (const entrada of ["+5547996751010", "(47) 99675-1010", "47996751010"]) {
      expect(relatorioDiarioPatchSchema.parse({ ativo: true, telefone: entrada }).telefone).toBe(
        "+5547996751010",
      );
    }
  });

  it("recusa telefone que não vira E.164", () => {
    for (const entrada of ["", "  ", "123", "telefone", "+0000000000000000"]) {
      expect(
        relatorioDiarioPatchSchema.safeParse({ ativo: true, telefone: entrada }).success,
        `deveria recusar: ${JSON.stringify(entrada)}`,
      ).toBe(false);
    }
  });

  it("nome vazio ou acima de 80 é recusado; espaço nas pontas é aparado", () => {
    expect(relatorioDiarioPatchSchema.safeParse({ nome: "   " }).success).toBe(false);
    expect(relatorioDiarioPatchSchema.safeParse({ nome: "a".repeat(81) }).success).toBe(false);
    expect(relatorioDiarioPatchSchema.parse({ nome: "  Ana  " }).nome).toBe("Ana");
  });

  it("ativo precisa ser booleano de verdade", () => {
    expect(relatorioDiarioPatchSchema.safeParse({ ativo: "true" }).success).toBe(false);
  });
});

describe("PATCH /api/v1/settings/relatorio-diario", () => {
  it("desligar sem telefone grava sem apagar o número salvo", async () => {
    const { updates } = banco({ settings: comSalvo(SALVO) });
    const { PATCH } = await import("@/app/api/v1/settings/relatorio-diario/route");

    const res = await PATCH(patch({ ativo: false }));
    const corpo = (await res.json()) as { data: Record<string, unknown> };

    expect(res.status).toBe(200);
    expect(corpo.data).toEqual({ ativo: false, telefone: "(**) ****-1010", nome: "Ana" });
    expect(updates[0]).toEqual({
      settings: { relatorio_diario: { ativo: false, telefone: "+5547996751010", nome: "Ana" } },
    });
  });

  it("renomear sem telefone grava o nome novo e mantém o número", async () => {
    const { updates } = banco({ settings: comSalvo(SALVO) });
    const { PATCH } = await import("@/app/api/v1/settings/relatorio-diario/route");

    const res = await PATCH(patch({ nome: "Bia" }));
    const corpo = (await res.json()) as { data: Record<string, unknown> };

    expect(res.status).toBe(200);
    expect(corpo.data).toEqual({ ativo: true, telefone: "(**) ****-1010", nome: "Bia" });
    expect(updates[0]).toEqual({
      settings: { relatorio_diario: { ativo: true, telefone: "+5547996751010", nome: "Bia" } },
    });
  });

  it("ligar sem telefone salvo nem enviado é 409 e não grava", async () => {
    const { updates } = banco({ settings: {} });
    const { PATCH } = await import("@/app/api/v1/settings/relatorio-diario/route");

    const res = await PATCH(patch({ ativo: true }));
    const corpo = (await res.json()) as { error: { code: string } };

    expect(res.status).toBe(409);
    expect(corpo.error.code).toBe("relatorio_diario_sem_telefone");
    expect(updates).toHaveLength(0);
  });

  it("ligar com telefone no corpo funciona e grava a chave inteira", async () => {
    const { updates } = banco({ settings: { branding: { cor: "#123456" } } });
    const { PATCH } = await import("@/app/api/v1/settings/relatorio-diario/route");

    const res = await PATCH(patch(CORPO_OK));
    const corpo = (await res.json()) as { data: Record<string, unknown> };

    expect(res.status).toBe(200);
    expect(corpo.data).toEqual({ ativo: true, telefone: "(**) ****-1010", nome: "Ana" });
    expect(updates).toHaveLength(1);
    expect(updates[0]).toEqual({
      settings: {
        branding: { cor: "#123456" },
        relatorio_diario: { ativo: true, telefone: "+5547996751010", nome: "Ana" },
      },
    });
  });

  it("audit registra a decisão mas NÃO o telefone", async () => {
    banco({ settings: {} });
    const { PATCH } = await import("@/app/api/v1/settings/relatorio-diario/route");

    await PATCH(patch(CORPO_OK));

    expect(audit).toHaveBeenCalledTimes(1);
    const entrada = vi.mocked(audit).mock.calls[0]![0] as unknown as {
      action: string;
      metadata: Record<string, unknown>;
    };
    expect(entrada.action).toBe("relatorio_diario.config_changed");
    expect(entrada.metadata).toEqual({ ativo: true, nome: "Ana" });
    expect(JSON.stringify(entrada)).not.toContain("5547996751010");
  });

  it("corpo vazio é 400 e NÃO toca no banco", async () => {
    const { updates } = banco({ settings: {} });
    const { PATCH } = await import("@/app/api/v1/settings/relatorio-diario/route");

    const res = await PATCH(patch({}));
    const corpo = (await res.json()) as { error: { code: string } };

    expect(res.status).toBe(400);
    expect(corpo.error.code).toBe("invalid_request");
    expect(createAdminClient).not.toHaveBeenCalled();
    expect(updates).toHaveLength(0);
  });

  it("leitura que falhou é 500 e NÃO faz update (merge sobre vazio apagaria settings)", async () => {
    const { updates } = banco({ erroLeitura: { message: "timeout" } });
    const { PATCH } = await import("@/app/api/v1/settings/relatorio-diario/route");

    const res = await PATCH(patch({ ativo: false }));

    expect(res.status).toBe(500);
    expect(updates).toHaveLength(0);
  });

  it("quem não é admin recebe 403 e nada é lido nem gravado", async () => {
    sessao("manager");
    const { updates } = banco({ settings: {} });
    const { PATCH } = await import("@/app/api/v1/settings/relatorio-diario/route");

    const res = await PATCH(patch(CORPO_OK));

    expect(res.status).toBe(403);
    expect(createAdminClient).not.toHaveBeenCalled();
    expect(updates).toHaveLength(0);
  });
});

describe("GET /api/v1/settings/relatorio-diario", () => {
  it("sem configuração devolve desligado com telefone nulo", async () => {
    banco({ settings: { outro: 1 } });
    const { GET } = await import("@/app/api/v1/settings/relatorio-diario/route");

    const res = await GET(new NextRequest("http://x/api/v1/settings/relatorio-diario"));
    const corpo = (await res.json()) as { data: unknown };

    expect(res.status).toBe(200);
    expect(corpo.data).toEqual({ ativo: false, telefone: null, nome: null });
  });

  it("configurado devolve o telefone mascarado e o nome", async () => {
    banco({ settings: comSalvo(SALVO) });
    const { GET } = await import("@/app/api/v1/settings/relatorio-diario/route");

    const res = await GET(new NextRequest("http://x/api/v1/settings/relatorio-diario"));
    const corpo = (await res.json()) as { data: Record<string, unknown> };

    expect(corpo.data).toEqual({ ativo: true, telefone: "(**) ****-1010", nome: "Ana" });
  });
});

describe("máscara do telefone", () => {
  it("só os quatro últimos dígitos aparecem", () => {
    const tela = estadoParaTela({ ativo: true, telefone: "+5547996751010", nome: "Ana" });
    expect(tela.telefone).toBe("(**) ****-1010");
    expect(tela.telefone).not.toContain("99675");
  });
});
