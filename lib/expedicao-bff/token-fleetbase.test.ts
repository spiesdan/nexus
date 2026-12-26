import { generateKeyPairSync } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SessaoSsoValidada } from "./sessao";

/**
 * A-03b — token curto de usuário Fleetbase (15–30 min) só no servidor do BFF:
 * troca por nova asserção SSO, validação de TTL 900..1800 s, cifra AES-256-GCM
 * com AAD organization_id:session_id, reaproveitamento antes de expirar,
 * renovação após expirar, revogação e recusa de respostas inválidas/401.
 * Token nunca em claro no banco/retorno público/log.
 */
const ORG_A = "0e0401aa-0000-4000-8000-0000000000a1";
const COMPANY_A = "0e0401aa-2222-4000-8000-0000000000a1";
const SESSION_ID = "0e0401aa-3333-4000-8000-0000000000a1";
const USER_A = "0e0401aa-1111-4000-8000-0000000000a1";
const CHAVE_AES = Buffer.alloc(32, 7).toString("base64");
const { privateKey } = generateKeyPairSync("ed25519");
const PEM = privateKey.export({ type: "pkcs8", format: "pem" }).toString();

const SESSION: SessaoSsoValidada = {
  id: SESSION_ID,
  organizationId: ORG_A,
  userId: USER_A,
  papel: "agent",
  companyUuid: COMPANY_A,
  scope: ["expedicao:read", "expedicao:write", "expedicao:dispatch"],
  expiraEm: "2099-01-01T00:00:00Z",
  jti: "0e0401aa-4444-4000-8000-0000000000a1",
};

const mocks = vi.hoisted(() => ({
  tokenRow: null as Record<string, unknown> | null,
  conexao: {
    company_uuid: "0e0401aa-2222-4000-8000-0000000000a1",
    origem_url: null as string | null,
    ativa: true,
    credencial_cifrada: null,
    credencial_iv: null,
    credencial_tag: null,
    credencial_kid: null,
  } as Record<string, unknown>,
  upserts: [] as Array<Record<string, unknown>>,
  updates: [] as Array<Record<string, unknown>>,
  upsertError: null as { code?: string } | null,
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      if (table === "expedicao_bff_tokens_fleetbase") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: mocks.tokenRow, error: null }),
              }),
            }),
          }),
          upsert: (row: Record<string, unknown>) => {
            mocks.upserts.push(row);
            return {
              select: () => ({
                maybeSingle: async () => {
                  if (mocks.upsertError) return { data: null, error: mocks.upsertError };
                  mocks.tokenRow = { ...row };
                  return { data: { id: "token-1" }, error: null };
                },
              }),
            };
          },
          update: (row: Record<string, unknown>) => {
            const chain = {
              eq: () => chain,
              is: async () => {
                mocks.updates.push(row);
                if (mocks.tokenRow) Object.assign(mocks.tokenRow, row);
                return { error: null };
              },
            };
            return chain;
          },
        };
      }
      if (table === "expedicao_conexoes") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: mocks.conexao, error: null }),
            }),
          }),
        };
      }
      return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) };
    },
  }),
}));

async function modulo() {
  return import("@/lib/expedicao-bff/token-fleetbase");
}

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("EXPEDICAO_CRED_AES_KEYS", JSON.stringify({ v1: CHAVE_AES }));
  vi.stubEnv("EXPEDICAO_CRED_AES_KID", "v1");
  vi.stubEnv(
    "EXPEDICAO_SSO_JWT_KEYS",
    JSON.stringify({ v1: { alg: "EdDSA", private_key_pem: PEM } }),
  );
  vi.stubEnv("EXPEDICAO_SSO_JWT_KID", "v1");
  vi.stubEnv("EXPEDICAO_ZONA_ORIGEM_PADRAO", "https://93.184.216.34");
  mocks.tokenRow = null;
  mocks.upserts = [];
  mocks.updates = [];
  mocks.upsertError = null;
  mocks.conexao.ativa = true;
  mocks.conexao.origem_url = null;
  mocks.conexao.company_uuid = COMPANY_A;
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

function transporteFake(respostas: Array<{ status: number; json: unknown }>) {
  const chamadas: Array<{ method: string; caminho: string; headers: Record<string, string>; body?: Buffer }> = [];
  const transporte = vi.fn(async (args: { method: string; caminho: string; headers: Record<string, string>; body?: Buffer }) => {
    chamadas.push({ method: args.method, caminho: args.caminho, headers: args.headers, body: args.body });
    const r = respostas.shift() ?? { status: 200, json: { token: "flb_test_token_sintetico_padrao", expires_in: 1200 } };
    return {
      status: r.status,
      json: r.json,
      bytes: Buffer.from(JSON.stringify(r.json ?? {}), "utf8"),
      headers: {},
    };
  });
  return { transporte, chamadas };
}

const AGORA = 1_800_000_000_000;

describe("A-03b: token curto Fleetbase no servidor do BFF", () => {
  it("troca asserção SSO pelo token curto, cifra com AAD org:session e reaproveita antes de expirar", async () => {
    const { obterTokenFleetbase } = await modulo();
    const { transporte, chamadas } = transporteFake([
      { status: 200, json: { token: "flb_test_token_sintetico_0001", expires_in: 1200 } },
      { status: 200, json: { token: "flb_test_token_sintetico_0002", expires_in: 1200 } },
    ]);
    const r1 = await obterTokenFleetbase(SESSION, { agoraMs: AGORA, transporte });
    expect(r1.token).toBe("flb_test_token_sintetico_0001");
    expect(chamadas).toHaveLength(1);
    expect(chamadas[0]?.method).toBe("POST");
    expect(chamadas[0]?.caminho).toBe("/int/v1/expedicao/sso/exchange");
    const body = JSON.parse(chamadas[0]!.body!.toString("utf8"));
    expect(body.assertion.split(".")).toHaveLength(3);

    const gravado = mocks.upserts[0]!;
    expect(JSON.stringify(gravado)).not.toContain("flb_test_token_sintetico_0001");
    expect(gravado.revogado_em).toBeNull();

    const cripto = await import("@/lib/expedicao-bff/cripto");
    const claro = cripto.decifrarSegredo(
      cripto.deBytea({
        cifrado: gravado.token_cifrado,
        iv: gravado.token_iv,
        tag: gravado.token_tag,
        kid: String(gravado.token_kid),
      }),
      `${ORG_A}:${SESSION_ID}`,
    );
    expect(claro).toBe("flb_test_token_sintetico_0001");
    expect(() =>
      cripto.decifrarSegredo(
        cripto.deBytea({
          cifrado: gravado.token_cifrado,
          iv: gravado.token_iv,
          tag: gravado.token_tag,
          kid: String(gravado.token_kid),
        }),
        `${ORG_A}:outra-sessao`,
      ),
    ).toThrow(expect.objectContaining({ name: "CifraInvalidaError" }));

    // Segunda chamada dentro da validade usa a linha cifrada, sem nova troca.
    const r2 = await obterTokenFleetbase(SESSION, { agoraMs: AGORA + 60_000, transporte });
    expect(r2.token).toBe("flb_test_token_sintetico_0001");
    expect(chamadas).toHaveLength(1);

    // Perto de expirar renova via nova asserção e grava o token novo.
    const r3 = await obterTokenFleetbase(SESSION, { agoraMs: AGORA + 1200_000, transporte });
    expect(r3.token).toBe("flb_test_token_sintetico_0002");
    expect(chamadas).toHaveLength(2);
  });

  it("rejeita TTL fora de 15–30 min, status 401 e token com espaço; nunca grava em claro", async () => {
    const { obterTokenFleetbase, TokenFleetbaseIndisponivelError, TokenFleetbaseNaoAutorizadoError } =
      await modulo();
    const curto = transporteFake([{ status: 200, json: { token: "flb_test_token_ok_0001", expires_in: 60 } }]);
    await expect(
      obterTokenFleetbase(SESSION, { agoraMs: AGORA, transporte: curto.transporte }),
    ).rejects.toBeInstanceOf(TokenFleetbaseIndisponivelError);

    const longo = transporteFake([{ status: 200, json: { token: "flb_test_token_ok_0001", expires_in: 7200 } }]);
    await expect(
      obterTokenFleetbase(SESSION, { agoraMs: AGORA, transporte: longo.transporte }),
    ).rejects.toBeInstanceOf(TokenFleetbaseIndisponivelError);

    const negado = transporteFake([{ status: 401, json: { error: "no" } }]);
    await expect(
      obterTokenFleetbase(SESSION, { agoraMs: AGORA, transporte: negado.transporte }),
    ).rejects.toBeInstanceOf(TokenFleetbaseNaoAutorizadoError);

    const ruim = transporteFake([
      { status: 200, json: { token: "flb_test token com espaco", expires_in: 1200 } },
    ]);
    await expect(
      obterTokenFleetbase(SESSION, { agoraMs: AGORA, transporte: ruim.transporte }),
    ).rejects.toBeInstanceOf(TokenFleetbaseIndisponivelError);
    expect(mocks.upserts).toHaveLength(0);
  });

  it("conexão inativa/company divergente → indisponível; revogação grava revogado_em e força nova troca", async () => {
    const { obterTokenFleetbase, revogarTokenFleetbaseSessao } = await modulo();
    const { transporte, chamadas } = transporteFake([
      { status: 200, json: { token: "flb_test_token_sintetico_0001", expires_in: 1200 } },
      { status: 200, json: { token: "flb_test_token_sintetico_0002", expires_in: 1200 } },
    ]);
    await obterTokenFleetbase(SESSION, { agoraMs: AGORA, transporte });
    const ok = await revogarTokenFleetbaseSessao(SESSION, "logout");
    expect(ok).toBe(true);
    expect(mocks.tokenRow?.revogado_em).toBeTruthy();
    expect(mocks.tokenRow?.revogado_motivo).toBe("logout");

    const r = await obterTokenFleetbase(SESSION, { agoraMs: AGORA + 1000, transporte });
    expect(r.token).toBe("flb_test_token_sintetico_0002");
    expect(chamadas).toHaveLength(2);

    mocks.conexao.ativa = false;
    mocks.tokenRow = null;
    await expect(
      obterTokenFleetbase(SESSION, { agoraMs: AGORA, transporte }),
    ).rejects.toThrow();
  });
});
