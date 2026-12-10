import { describe, expect, it } from "vitest";

import { claimsDoAccessToken, mfaFrescoNoTurno } from "./prova-de-mfa-no-turno";

function token(claims: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return `${header}.${payload}.assinatura`;
}

const AGORA = Date.parse("2026-12-10T18:00:00.000Z");

describe("prova de MFA no turno", () => {
  it("lê session_id, aal e amr do JWT da sessão", () => {
    const claims = claimsDoAccessToken(
      token({ sub: "u1", session_id: "s1", aal: "aal2", amr: [{ method: "totp", timestamp: 1 }] }),
    );
    expect(claims).toMatchObject({ sub: "u1", session_id: "s1", aal: "aal2" });
  });

  it("aceita TOTP provado nos últimos 5 minutos", () => {
    const claims = claimsDoAccessToken(
      token({
        aal: "aal2",
        amr: [
          { method: "password", timestamp: AGORA / 1000 - 600 },
          { method: "totp", timestamp: AGORA / 1000 - 30 },
        ],
      }),
    );
    expect(mfaFrescoNoTurno(claims, AGORA)).toBe(true);
  });

  it("recusa TOTP antigo, aal1, amr sem timestamp e token inválido", () => {
    const antigo = claimsDoAccessToken(
      token({ aal: "aal2", amr: [{ method: "totp", timestamp: AGORA / 1000 - 301 }] }),
    );
    expect(mfaFrescoNoTurno(antigo, AGORA)).toBe(false);

    const aal1 = claimsDoAccessToken(token({ aal: "aal1", amr: [{ method: "totp", timestamp: AGORA / 1000 }] }));
    expect(mfaFrescoNoTurno(aal1, AGORA)).toBe(false);

    const semTs = claimsDoAccessToken(token({ aal: "aal2", amr: [{ method: "totp" }] }));
    expect(mfaFrescoNoTurno(semTs, AGORA)).toBe(false);

    expect(claimsDoAccessToken("nao-e-jwt")).toBeNull();
    expect(mfaFrescoNoTurno(null, AGORA)).toBe(false);
  });
});
