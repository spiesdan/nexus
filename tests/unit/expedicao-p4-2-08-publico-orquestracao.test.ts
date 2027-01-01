/* eslint-disable @typescript-eslint/no-explicit-any -- banco e zona mockados (teste) */
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * P4.2-08 — orquestração pública (`consultarTrackingPublico` /
 * `verificarPinTrackingPublico`): zona primeiro; 429/503 propagam; o legado
 * Supabase (G2) SÓ responde com a organização DESLIGADA na zona — nunca após
 * o 404 uniforme da zona com a flag ligada (condição vinculante do #20);
 * estado indeterminado da flag → 503 fail-closed. Nenhuma rede real.
 */

const estado = vi.hoisted(() => ({
  zoneConsultar: {} as { tipo: string; tracking?: unknown; retryAfterSec?: number },
  zoneVerificar: {} as { tipo: string; comprovantePin?: string; expiraEm?: string; retryAfterSec?: number },
  flag: "desligado" as "ligado" | "desligado" | "indisponivel",
  chamadasFlag: [] as string[],
  chamadasZona: [] as Array<{ fn: string; args: any }>,
  rows: [] as Array<Record<string, unknown>>,
  consultasDb: 0,
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (tabela: string) => {
      const filtros: Array<{ col: string; val: unknown }> = [];
      const builder: any = {
        select: () => builder,
        eq: (col: string, val: unknown) => {
          filtros.push({ col, val });
          return builder;
        },
        maybeSingle: async () => {
          if (tabela !== "expedicao_tracking_publico") return { data: null, error: null };
          estado.consultasDb += 1;
          const encontrada = estado.rows.find((r) => filtros.every((f) => r[f.col] === f.val));
          return { data: encontrada ?? null, error: null };
        },
      };
      return builder;
    },
  }),
}));

vi.mock("@/lib/expedicao-bff/p4-2-08-publico", () => ({
  consultarZonaPublicoP4208: async (args: any) => {
    estado.chamadasZona.push({ fn: "consultar", args });
    return estado.zoneConsultar;
  },
  verificarPinZonaPublicoP4208: async (args: any) => {
    estado.chamadasZona.push({ fn: "verificar", args });
    return estado.zoneVerificar;
  },
  estadoFlagRastreioP4208: async (orgId: string) => {
    estado.chamadasFlag.push(orgId);
    return estado.flag;
  },
  numeroPublicoP4208Valido: (n: string) => /^[A-Za-z0-9._-]{4,80}$/.test(n),
  tokenPublicoP4208Valido: (t: string) => /^[A-Za-z0-9._~-]{8,200}$/.test(t),
  pinPublicoP4208Valido: (p: string) => /^\d{6}$/.test(p),
}));

import { P4208IndisponivelError } from "@/lib/expedicao-bff/p4-2-08-erros";
import { consultarTrackingPublico, verificarPinTrackingPublico } from "@/lib/expedicao-bff/publico";

const NUMERO = "PED-0001";
const TOKEN = "tok_".padEnd(43, "a");
const PIN = "123456";
const ORG = "0a000000-0000-4000-8000-000000000001";
const sha = (v: string) => createHash("sha256").update(v, "utf8").digest("hex");

function semearLegado(extra: Record<string, unknown> = {}) {
  estado.rows = [
    {
      numero: NUMERO,
      token_hash: sha(TOKEN),
      pin_hash: sha(PIN),
      status: "em_rota",
      atualizado_em: "2026-12-31T12:00:00Z",
      eventos: [{ descricao: "Saiu para entrega", criado_em: "2026-12-31T11:00:00Z" }],
      organization_id: ORG,
      ...extra,
    },
  ];
}

const ZONA_OK = {
  numero: NUMERO,
  status: "em_rota",
  status_rotulo: "Em rota",
  atualizado_em: "2026-12-31T12:00:00+00:00",
  em_rota: true,
  expira_em: "2027-01-01T12:00:00+00:00",
  janela: null,
  instrucoes: [{ codigo: "entrega_em_rota", texto: "Seu pedido está em rota de entrega." }],
  eventos: [{ descricao: "Pedido criado", criado_em: "2026-12-31T09:00:00+00:00" }],
  provas: [],
  marca: { nome: "Transportadora A", logo_url: null, cor_primaria: "#112233", rodape_legal: "Expedição Nexus" },
};

beforeEach(() => {
  estado.zoneConsultar = { tipo: "nao_configurada" };
  estado.zoneVerificar = { tipo: "nao_configurada" };
  estado.flag = "desligado";
  estado.chamadasFlag = [];
  estado.chamadasZona = [];
  estado.rows = [];
  estado.consultasDb = 0;
});

describe("consultarTrackingPublico — zona primeiro e fallback legado só com a org desligada", () => {
  it("zona 200 → devolve o payload da zona (com extras) sem tocar o legado", async () => {
    estado.zoneConsultar = { tipo: "ok", tracking: ZONA_OK };
    const r = await consultarTrackingPublico({ numero: NUMERO, token: TOKEN });
    expect(r).toEqual(ZONA_OK);
    expect(estado.chamadasZona[0]).toMatchObject({ fn: "consultar", args: { numero: NUMERO, token: TOKEN } });
    expect(estado.consultasDb).toBe(0);
    expect(estado.chamadasFlag).toEqual([]);
  });

  it("zona 429 → P4208MuitasRequisicoesError com Retry-After; zona 503 → P4208IndisponivelError (sem legado)", async () => {
    semearLegado();
    estado.zoneConsultar = { tipo: "muitas_requisicoes", retryAfterSec: 37 };
    await expect(consultarTrackingPublico({ numero: NUMERO, token: TOKEN })).rejects.toMatchObject({
      name: "P4208MuitasRequisicoesError",
      retryAfterSec: 37,
    });
    expect(estado.consultasDb).toBe(0);

    estado.zoneConsultar = { tipo: "indisponivel" };
    await expect(consultarTrackingPublico({ numero: NUMERO, token: TOKEN })).rejects.toBeInstanceOf(
      P4208IndisponivelError,
    );
    expect(estado.consultasDb).toBe(0);
    expect(estado.chamadasFlag).toEqual([]);
  });

  it("zona 404 + org DESLIGADA + token do legado confere → legado responde o escopo mínimo", async () => {
    semearLegado();
    estado.flag = "desligado";
    estado.zoneConsultar = { tipo: "nao_encontrado" };
    const r = await consultarTrackingPublico({ numero: NUMERO, token: TOKEN });
    expect(r).toEqual({
      numero: NUMERO,
      status: "em_rota",
      atualizado_em: "2026-12-31T12:00:00Z",
      eventos: [{ descricao: "Saiu para entrega", criado_em: "2026-12-31T11:00:00Z" }],
    });
    expect(estado.chamadasFlag).toEqual([ORG]);
  });

  it("zona 404 + org LIGADA → 404 uniforme (null), NUNCA legado (anula revogação/expiração/PIN)", async () => {
    semearLegado();
    estado.flag = "ligado";
    estado.zoneConsultar = { tipo: "nao_encontrado" };
    expect(await consultarTrackingPublico({ numero: NUMERO, token: TOKEN })).toBeNull();
    expect(estado.chamadasFlag).toEqual([ORG]);
  });

  it("zona 404 + estado da flag indeterminado → 503 fail-closed, sem fallback silencioso", async () => {
    semearLegado();
    estado.flag = "indisponivel";
    estado.zoneConsultar = { tipo: "nao_encontrado" };
    await expect(consultarTrackingPublico({ numero: NUMERO, token: TOKEN })).rejects.toBeInstanceOf(
      P4208IndisponivelError,
    );
  });

  it("zona 404 sem linha legada ou com token divergente → null sem consultar flag", async () => {
    estado.zoneConsultar = { tipo: "nao_encontrado" };
    expect(await consultarTrackingPublico({ numero: NUMERO, token: TOKEN })).toBeNull();
    semearLegado();
    expect(await consultarTrackingPublico({ numero: NUMERO, token: "outro-token-qualquer" })).toBeNull();
    expect(estado.chamadasFlag).toEqual([]);
  });

  it("BFF sem segredo HMAC (zona nao_configurada) → legado só com a org desligada", async () => {
    semearLegado();
    estado.zoneConsultar = { tipo: "nao_configurada" };
    estado.flag = "desligado";
    expect((await consultarTrackingPublico({ numero: NUMERO, token: TOKEN }))?.numero).toBe(NUMERO);
    estado.flag = "ligado";
    expect(await consultarTrackingPublico({ numero: NUMERO, token: TOKEN })).toBeNull();
  });

  it("forma inválida de numero/token → null sem chamar a zona", async () => {
    expect(await consultarTrackingPublico({ numero: "ab", token: TOKEN })).toBeNull();
    expect(await consultarTrackingPublico({ numero: NUMERO, token: null })).toBeNull();
    expect(await consultarTrackingPublico({ numero: NUMERO, token: "curto" })).toBeNull();
    expect(await consultarTrackingPublico({ numero: NUMERO, token: "a".repeat(513) })).toBeNull();
    expect(estado.chamadasZona).toEqual([]);
  });

  it("OBS token legado: token com +, /, = ou >200 chars (formato G2) pula a zona e cai no legado com a trava de flag", async () => {
    semearLegado();
    estado.flag = "desligado";
    for (const tokenLegado of ["aa+b/c=d=", "x".repeat(201)]) {
      estado.rows[0]!.token_hash = sha(tokenLegado);
      expect((await consultarTrackingPublico({ numero: NUMERO, token: tokenLegado }))?.numero).toBe(NUMERO);
    }
    expect(estado.chamadasZona).toEqual([]);
    estado.flag = "ligado";
    expect(await consultarTrackingPublico({ numero: NUMERO, token: "x".repeat(201) })).toBeNull();
    expect(estado.chamadasZona).toEqual([]);
  });

  it("repassa comprovantePin/headers à zona (cookie HttpOnly vindo da rota)", async () => {
    estado.zoneConsultar = { tipo: "ok", tracking: ZONA_OK };
    const headers = new Headers({ "x-forwarded-for": "203.0.113.9" });
    await consultarTrackingPublico({ numero: NUMERO, token: TOKEN, comprovantePin: "comp".repeat(11), headers });
    expect(estado.chamadasZona[0]!.args).toMatchObject({
      numero: NUMERO,
      token: TOKEN,
      comprovantePin: "comp".repeat(11),
      headers,
    });
  });
});

describe("verificarPinTrackingPublico — zona primeiro; PIN 6 dígitos; legado só com org desligada", () => {
  it("com token e zona 200 → devolve comprovantePin/expiraEm (sem legado)", async () => {
    semearLegado();
    estado.zoneVerificar = {
      tipo: "ok",
      comprovantePin: "c".repeat(43),
      expiraEm: "2027-01-01T03:00:00+00:00",
    };
    const r = await verificarPinTrackingPublico({ numero: NUMERO, token: TOKEN, pin: PIN });
    expect(r).toEqual({
      numero: NUMERO,
      comprovantePin: "c".repeat(43),
      expiraEm: "2027-01-01T03:00:00+00:00",
    });
    expect(estado.chamadasZona[0]).toMatchObject({ fn: "verificar", args: { numero: NUMERO, token: TOKEN, pin: PIN } });
    expect(estado.consultasDb).toBe(0);
  });

  it("PIN malformado não é 422: vai sem pin (zona trata como ausente → 404 uniforme)", async () => {
    estado.zoneVerificar = { tipo: "nao_encontrado" };
    expect(await verificarPinTrackingPublico({ numero: NUMERO, token: TOKEN, pin: "12ab" })).toBeNull();
    expect(estado.chamadasZona[0]!.args.pin).toBeNull();
  });

  it("zona 429/503 propagam sem cair no legado", async () => {
    semearLegado();
    estado.zoneVerificar = { tipo: "muitas_requisicoes", retryAfterSec: 900 };
    await expect(
      verificarPinTrackingPublico({ numero: NUMERO, token: TOKEN, pin: PIN }),
    ).rejects.toMatchObject({ name: "P4208MuitasRequisicoesError", retryAfterSec: 900 });
    estado.zoneVerificar = { tipo: "indisponivel" };
    await expect(
      verificarPinTrackingPublico({ numero: NUMERO, token: TOKEN, pin: PIN }),
    ).rejects.toBeInstanceOf(P4208IndisponivelError);
    expect(estado.consultasDb).toBe(0);
  });

  it("zona 404 + legado: PIN correto só com a org desligada; org ligada → null", async () => {
    semearLegado();
    estado.zoneVerificar = { tipo: "nao_encontrado" };
    estado.flag = "desligado";
    expect(await verificarPinTrackingPublico({ numero: NUMERO, token: TOKEN, pin: PIN })).toEqual({ numero: NUMERO });
    estado.flag = "ligado";
    expect(await verificarPinTrackingPublico({ numero: NUMERO, token: TOKEN, pin: PIN })).toBeNull();
    estado.flag = "indisponivel";
    await expect(
      verificarPinTrackingPublico({ numero: NUMERO, token: TOKEN, pin: PIN }),
    ).rejects.toBeInstanceOf(P4208IndisponivelError);
  });

  it("sem token (cliente legado) vai direto ao legado com a trava de flag; PIN errado/ausente → null", async () => {
    semearLegado();
    estado.flag = "desligado";
    expect(await verificarPinTrackingPublico({ numero: NUMERO, pin: PIN })).toEqual({ numero: NUMERO });
    expect(estado.chamadasZona).toEqual([]);
    expect(await verificarPinTrackingPublico({ numero: NUMERO, pin: "654321" })).toBeNull();
    expect(await verificarPinTrackingPublico({ numero: NUMERO, pin: "123" })).toBeNull();
    expect(await verificarPinTrackingPublico({ numero: "PED-9999", pin: PIN })).toBeNull();
    estado.flag = "ligado";
    expect(await verificarPinTrackingPublico({ numero: NUMERO, pin: PIN })).toBeNull();
  });
});
