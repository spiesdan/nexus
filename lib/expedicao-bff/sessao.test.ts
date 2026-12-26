import { createHash } from "node:crypto";

import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * F-4/A-03a — sessão curta `exs_` do SSO: validação com revalidação ao vivo
 * (company/conexão ativa, membership aceita/não revogada, papel+scope atuais)
 * e revogação/logout com `revogado_em`/`revogado_motivo`. Token só como hash;
 * qualquer divergência ou erro de banco falha fechado (null/false).
 */
const ORG_A = "0e0399ee-0000-4000-8000-0000000000a1";
const ORG_B = "0e0399ee-0000-4000-8000-0000000000b1";
const USER_A = "0e0399ee-1111-4000-8000-0000000000a1";
const COMPANY_A = "0e0399ee-2222-4000-8000-0000000000a1";
const COMPANY_B = "0e0399ee-2222-4000-8000-0000000000b1";
const JTI = "0e0399ee-3333-4000-8000-0000000000a1";
const TOKEN = "exs_ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const TOKEN_HASH = createHash("sha256").update(TOKEN, "utf8").digest("hex");
const FUTURO = "2099-01-01T00:00:00.000Z";
const PASSADO = "2020-01-01T00:00:00.000Z";

interface SessaoRow {
  id: string;
  organization_id: string;
  token_hash: string;
  user_id: string;
  papel: string;
  company_uuid: string;
  scope: string[];
  expira_em: string;
  revogado_em: string | null;
  revogado_motivo: string | null;
  jti: string;
}

const mocks = vi.hoisted(() => ({
  session: null as SessaoRow | null,
  sessionErro: null as { code?: string } | null,
  conexao: null as { company_uuid: string; ativa: boolean } | null,
  conexaoErro: null as { code?: string } | null,
  membro: null as { role: string; accepted_at: string | null; revoked_at: string | null } | null,
  membroErro: null as { code?: string } | null,
  updateErro: null as { code?: string } | null,
  updates: [] as Array<Record<string, unknown>>,
  calls: [] as string[],
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const q: {
        filtros: Record<string, unknown>;
        updateRow: Record<string, unknown> | null;
      } = { filtros: {}, updateRow: null };
      const builder = {
        select: () => builder,
        eq: (col: string, valor: unknown) => {
          q.filtros[col] = valor;
          return builder;
        },
        is: (col: string, valor: unknown) => {
          q.filtros[`is:${col}`] = valor;
          return builder;
        },
        update: (row: Record<string, unknown>) => {
          q.updateRow = row;
          return builder;
        },
        maybeSingle: async () => {
          mocks.calls.push(table);
          if (q.updateRow) {
            if (mocks.updateErro) return { data: null, error: mocks.updateErro };
            if (table !== "expedicao_sso_sessoes" || !mocks.session) {
              return { data: null, error: null };
            }
            const casa = Object.entries(q.filtros).every(([k, v]) => {
              if (k === "is:revogado_em") return mocks.session!.revogado_em === v;
              return (mocks.session as unknown as Record<string, unknown>)[k] === v;
            });
            if (!casa) return { data: null, error: null };
            Object.assign(mocks.session, q.updateRow);
            mocks.updates.push({ filtros: { ...q.filtros }, row: { ...q.updateRow } });
            return { data: { id: mocks.session.id }, error: null };
          }
          if (table === "expedicao_sso_sessoes") {
            if (mocks.sessionErro) return { data: null, error: mocks.sessionErro };
            if (!mocks.session || mocks.session.token_hash !== q.filtros.token_hash) {
              return { data: null, error: null };
            }
            return { data: { ...mocks.session }, error: null };
          }
          if (table === "expedicao_conexoes") {
            if (mocks.conexaoErro) return { data: null, error: mocks.conexaoErro };
            if (mocks.conexao && q.filtros.organization_id !== ORG_A && q.filtros.organization_id !== ORG_B) {
              return { data: null, error: null };
            }
            return { data: mocks.conexao, error: null };
          }
          if (table === "user_organizations") {
            if (mocks.membroErro) return { data: null, error: mocks.membroErro };
            return { data: mocks.membro, error: null };
          }
          return { data: null, error: null };
        },
      };
      return builder;
    },
  }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.sessionErro = null;
  mocks.conexaoErro = null;
  mocks.membroErro = null;
  mocks.updateErro = null;
  mocks.updates = [];
  mocks.calls = [];
  mocks.session = {
    id: "sessao-1",
    organization_id: ORG_A,
    token_hash: TOKEN_HASH,
    user_id: USER_A,
    papel: "agent",
    company_uuid: COMPANY_A,
    scope: ["expedicao:read", "expedicao:write", "expedicao:dispatch"],
    expira_em: FUTURO,
    revogado_em: null,
    revogado_motivo: null,
    jti: JTI,
  };
  mocks.conexao = { company_uuid: COMPANY_A, ativa: true };
  mocks.membro = {
    role: "agent",
    accepted_at: "2026-01-01T00:00:00Z",
    revoked_at: null,
  };
});

describe("F-4: validarSessaoSso com revalidação ao vivo", () => {
  it("sessão válida devolve organização/usuário/papel/company/scope e nunca busca pelo token em claro", async () => {
    const { validarSessaoSso } = await import("@/lib/expedicao-bff/sessao");
    const r = await validarSessaoSso(TOKEN);
    expect(r).toMatchObject({
      id: "sessao-1",
      organizationId: ORG_A,
      userId: USER_A,
      papel: "agent",
      companyUuid: COMPANY_A,
      scope: ["expedicao:read", "expedicao:write", "expedicao:dispatch"],
      jti: JTI,
    });
    expect(JSON.stringify(mocks.updates)).not.toContain(TOKEN);
  });

  it("token malformado/ausente ou sessão inexistente/revogada/expirada → null sem reviver", async () => {
    const { validarSessaoSso } = await import("@/lib/expedicao-bff/sessao");
    expect(await validarSessaoSso("nao-e-token")).toBeNull();
    expect(await validarSessaoSso("")).toBeNull();
    mocks.session!.revogado_em = PASSADO;
    expect(await validarSessaoSso(TOKEN)).toBeNull();
    mocks.session!.revogado_em = null;
    mocks.session!.expira_em = PASSADO;
    expect(await validarSessaoSso(TOKEN)).toBeNull();
    expect(mocks.updates).toHaveLength(0);
  });

  it("papel rebaixado/removido ou membership revogada → null e grava revogado_em imediatamente", async () => {
    const { validarSessaoSso } = await import("@/lib/expedicao-bff/sessao");
    mocks.membro = { role: "viewer", accepted_at: "2026-01-01T00:00:00Z", revoked_at: null };
    expect(await validarSessaoSso(TOKEN)).toBeNull();
    expect(mocks.session!.revogado_em).not.toBeNull();
    expect(mocks.session!.revogado_motivo).toBe("papel_ou_membro_divergente");
    expect(await validarSessaoSso(TOKEN)).toBeNull();

    mocks.session!.revogado_em = null;
    mocks.session!.revogado_motivo = null;
    mocks.membro = {
      role: "agent",
      accepted_at: "2026-01-01T00:00:00Z",
      revoked_at: "2026-02-01T00:00:00Z",
    };
    expect(await validarSessaoSso(TOKEN)).toBeNull();
    expect(mocks.session!.revogado_em).not.toBeNull();

    mocks.session!.revogado_em = null;
    mocks.session!.revogado_motivo = null;
    mocks.membro = null;
    expect(await validarSessaoSso(TOKEN)).toBeNull();
    expect(mocks.session!.revogado_em).not.toBeNull();
  });

  it("company divergente ou conexão inativa → null e revoga com motivo company_divergente", async () => {
    const { validarSessaoSso } = await import("@/lib/expedicao-bff/sessao");
    mocks.conexao = { company_uuid: COMPANY_B, ativa: true };
    expect(await validarSessaoSso(TOKEN)).toBeNull();
    expect(mocks.session!.revogado_motivo).toBe("company_divergente");

    mocks.session!.revogado_em = null;
    mocks.session!.revogado_motivo = null;
    mocks.conexao = { company_uuid: COMPANY_A, ativa: false };
    expect(await validarSessaoSso(TOKEN)).toBeNull();
    expect(mocks.session!.revogado_motivo).toBe("company_divergente");
  });

  it("erro de banco em qualquer leitura falha fechado (null) sem emitir sessão", async () => {
    const { validarSessaoSso } = await import("@/lib/expedicao-bff/sessao");
    mocks.sessionErro = { code: "XX000" };
    expect(await validarSessaoSso(TOKEN)).toBeNull();
    mocks.sessionErro = null;
    mocks.conexaoErro = { code: "XX000" };
    expect(await validarSessaoSso(TOKEN)).toBeNull();
    mocks.conexaoErro = null;
    mocks.membroErro = { code: "XX000" };
    expect(await validarSessaoSso(TOKEN)).toBeNull();
  });
});

describe("F-4: revogarSessaoSso (logout/revogação)", () => {
  it("revoga a sessão uma vez gravando revogado_em/motivo; segundo logout é idempotente e não sobrescreve", async () => {
    const { revogarSessaoSso, validarSessaoSso } = await import("@/lib/expedicao-bff/sessao");
    expect(await revogarSessaoSso(TOKEN, "logout")).toBe(true);
    expect(mocks.session!.revogado_em).not.toBeNull();
    expect(mocks.session!.revogado_motivo).toBe("logout");
    const primeiro = mocks.session!.revogado_em;
    expect(await revogarSessaoSso(TOKEN, "outro_motivo")).toBe(false);
    expect(mocks.session!.revogado_em).toBe(primeiro);
    expect(mocks.session!.revogado_motivo).toBe("logout");
    expect(await validarSessaoSso(TOKEN)).toBeNull();
  });

  it("token inválido, sessão inexistente ou erro de banco → false (fail-closed); motivo vazio vira logout", async () => {
    const { revogarSessaoSso } = await import("@/lib/expedicao-bff/sessao");
    expect(await revogarSessaoSso("invalido")).toBe(false);
    mocks.session = null;
    expect(await revogarSessaoSso(TOKEN)).toBe(false);
    mocks.session = {
      id: "sessao-2",
      organization_id: ORG_A,
      token_hash: TOKEN_HASH,
      user_id: USER_A,
      papel: "manager",
      company_uuid: COMPANY_A,
      scope: ["expedicao:read", "expedicao:write", "expedicao:dispatch", "expedicao:manage"],
      expira_em: FUTURO,
      revogado_em: null,
      revogado_motivo: null,
      jti: JTI,
    };
    expect(await revogarSessaoSso(TOKEN, "   ")).toBe(true);
    expect(mocks.session.revogado_motivo).toBe("logout");
    mocks.session.revogado_em = null;
    mocks.session.revogado_motivo = null;
    mocks.updateErro = { code: "XX000" };
    expect(await revogarSessaoSso(TOKEN)).toBe(false);
  });
});
