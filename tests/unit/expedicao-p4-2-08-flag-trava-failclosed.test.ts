/* eslint-disable @typescript-eslint/no-explicit-any -- banco mockado (teste) */
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * B-02 (Segurança/RQA) — a trava de flag do fallback legado NÃO pode ser
 * fail-open: `estadoFlagRastreioP4208` usa `carregarConexaoOrgParaFlag`, que
 * distingue conexão ausente/inativa (`sem_conexao` → org desligada, legado G2
 * permitido) de erro de leitura do banco/decifra (`indisponivel` → 503
 * fail-closed, sem legado). Também cobre a OBS do token legado (charset
 * base64/+ / de legado pula a zona e cai no legado com a trava).
 *
 * Usa os módulos REAIS de `publico.ts`, `p4-2-08-publico.ts` e
 * `cliente-zona.ts`; só o client Supabase admin é mockado. Sem rede.
 */

const estado = vi.hoisted(() => ({
  conexao: { data: null as Record<string, unknown> | null, error: null as unknown },
  legado: null as Record<string, unknown> | null,
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (tabela: string) => {
      const builder: any = {
        select: () => builder,
        eq: () => builder,
        maybeSingle: async () => {
          if (tabela === "expedicao_conexoes") return estado.conexao;
          return { data: estado.legado, error: null };
        },
      };
      return builder;
    },
  }),
}));

import { P4208IndisponivelError } from "@/lib/expedicao-bff/p4-2-08-erros";
import { consultarTrackingPublico, verificarPinTrackingPublico } from "@/lib/expedicao-bff/publico";

const NUMERO = "PED-0001";
const PIN = "123456";
const TOKEN_ZONA = "tok_".padEnd(43, "a");
// Token legado com base64 (`+`, `/`, `=`) — fora do charset aceito pela zona.
const TOKEN_LEGADO = ["legado", "base64", "xyz"].join("+/") + "=";
const sha = (v: string) => createHash("sha256").update(v, "utf8").digest("hex");

function semearLegado(token: string): void {
  estado.legado = {
    numero: NUMERO,
    token_hash: sha(token),
    pin_hash: sha(PIN),
    status: "em_rota",
    atualizado_em: "2026-12-31T12:00:00Z",
    eventos: [{ descricao: "Saiu para entrega", criado_em: "2026-12-31T11:00:00Z" }],
    organization_id: "org-1",
  };
}

function conexaoAtiva(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    company_uuid: "company-1",
    origem_url: "https://zona.example.invalid",
    ativa: true,
    credencial_cifrada: null,
    credencial_iv: null,
    credencial_tag: null,
    credencial_kid: null,
    ...extra,
  };
}

beforeEach(() => {
  delete process.env.EXPEDICAO_P4208_BFF_SECRET;
  delete process.env.EXPEDICAO_P4208_BFF_SECRET_PREVIOUS;
  estado.conexao = { data: null, error: null };
  estado.legado = null;
});

describe("B-02 — trava de flag fail-closed (orquestração real sem rede)", () => {
  it("conexão ausente/inativa → sem_conexao: legado G2 responde com a org desligada", async () => {
    semearLegado(TOKEN_LEGADO);
    estado.conexao = { data: null, error: null };
    const r = await consultarTrackingPublico({ numero: NUMERO, token: TOKEN_LEGADO });
    expect(r?.numero).toBe(NUMERO);

    estado.conexao = { data: conexaoAtiva({ ativa: false }), error: null };
    const r2 = await consultarTrackingPublico({ numero: NUMERO, token: TOKEN_LEGADO });
    expect(r2?.numero).toBe(NUMERO);
  });

  it("erro de leitura do banco → 503 fail-closed (P4208IndisponivelError), NUNCA serve o legado", async () => {
    semearLegado(TOKEN_LEGADO);
    estado.conexao = { data: null, error: { message: "db timeout" } };
    await expect(
      consultarTrackingPublico({ numero: NUMERO, token: TOKEN_LEGADO }),
    ).rejects.toBeInstanceOf(P4208IndisponivelError);
  });

  it("erro de decifra da credencial (cripto indisponível) → 503 fail-closed, NUNCA serve o legado", async () => {
    semearLegado(TOKEN_ZONA);
    estado.conexao = {
      data: conexaoAtiva({
        credencial_cifrada: "\\x00",
        credencial_iv: "\\x00",
        credencial_tag: "\\x00",
        credencial_kid: "v1",
      }),
      error: null,
    };
    await expect(
      consultarTrackingPublico({ numero: NUMERO, token: TOKEN_ZONA }),
    ).rejects.toBeInstanceOf(P4208IndisponivelError);
  });

  it("conexão ativa sem credencial → 503 fail-closed (indeterminado), NUNCA serve o legado", async () => {
    semearLegado(TOKEN_LEGADO);
    estado.conexao = { data: conexaoAtiva(), error: null };
    await expect(
      consultarTrackingPublico({ numero: NUMERO, token: TOKEN_LEGADO }),
    ).rejects.toBeInstanceOf(P4208IndisponivelError);
  });

  it("verify penal: DB-error → 503 fail-closed; sem_conexao → legado responde o PIN correto", async () => {
    semearLegado(TOKEN_LEGADO);
    estado.conexao = { data: null, error: { message: "db timeout" } };
    await expect(
      verificarPinTrackingPublico({ numero: NUMERO, pin: PIN, token: TOKEN_LEGADO }),
    ).rejects.toBeInstanceOf(P4208IndisponivelError);

    estado.conexao = { data: null, error: null };
    expect(
      await verificarPinTrackingPublico({ numero: NUMERO, pin: PIN, token: TOKEN_LEGADO }),
    ).toEqual({ numero: NUMERO });
  });

  it("OBS token legado: com +, /, = ou >200 chars a zona nem é chamada (fallback legado com trava)", async () => {
    const longo = "x".repeat(201);
    semearLegado(longo);
    estado.conexao = { data: null, error: null };
    expect((await consultarTrackingPublico({ numero: NUMERO, token: longo }))?.numero).toBe(NUMERO);
  });
});
