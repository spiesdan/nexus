/* eslint-disable @typescript-eslint/no-explicit-any -- cliente Supabase fake (teste) */
import { describe, expect, it } from "vitest";

import { verificarUsuarioMfa } from "@/lib/expedicao-bff/console-mfa";

/**
 * Regressão do achado P4.1/G2 (evidência gates/p41-google-maps-staging-20270101.md):
 * em supabase-js 2.119.2 `admin.getUserById` e `admin.mfa.listFactors` dependem
 * de `this`; o código desacoplava (`const fn = client.auth?.admin?.getUserById`)
 * e toda sessão opaca `nexus_session` respondia 503 indisponivel.
 *
 * O fake abaixo lança se o método for chamado sem o `this` correto, como o
 * cliente real. Bound -> ok; desacoplado (unbound) -> indisponivel (503).
 */
const USER_ID = "e0000000-0000-4000-8000-0000000000a1";

function adminComThis() {
  const holder: { current?: any } = {};
  const admin = {
    auth: {
      admin: {
        getUserById: async function (this: unknown, id: string) {
          if (this !== holder.current) throw new TypeError("unbound getUserById");
          return {
            data: {
              user: {
                id,
                user_metadata: { full_name: "Pessoa Sintetica" },
                banned_until: null,
                deleted_at: null,
              },
            },
            error: null,
          };
        },
        mfa: {
          listFactors: async function (this: unknown, _opts: { userId: string }) {
            if (this !== holder.current?.mfa) throw new TypeError("unbound listFactors");
            return {
              data: {
                factors: [
                  {
                    id: "fator-1",
                    factor_type: "totp",
                    status: "verified",
                    created_at: "2026-01-01T00:00:00Z",
                    updated_at: "2026-01-01T00:00:00Z",
                  },
                ],
              },
              error: null,
            };
          },
        },
      },
    },
  };
  holder.current = admin.auth.admin;
  return admin;
}

describe("verificarUsuarioMfa — bind do cliente Supabase admin (console-mfa)", () => {
  it("bound: chama client.auth.admin.getUserById e ...mfa.listFactors como métodos e devolve ok", async () => {
    const r = await verificarUsuarioMfa(adminComThis(), USER_ID);
    expect(r).toMatchObject({ ok: true, nome: "Pessoa Sintetica" });
    if (r.ok) {
      expect(r.fatores).toHaveLength(1);
      expect(r.fatores[0]).toMatchObject({ id: "fator-1", tipo: "totp", status: "verified" });
      expect(r.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it("desacoplado (unbound, como o bug antigo): perde this -> indisponivel (503), nunca lança", async () => {
    const admin = adminComThis();
    const desacoplado = {
      auth: {
        admin: {
          getUserById: admin.auth.admin.getUserById,
          mfa: { listFactors: admin.auth.admin.mfa.listFactors },
        },
      },
    };
    await expect(verificarUsuarioMfa(desacoplado, USER_ID)).resolves.toEqual({
      ok: false,
      kind: "indisponivel",
    });
  });

  it("cliente sem os métodos admin -> indisponivel (fail-closed)", async () => {
    await expect(verificarUsuarioMfa({}, USER_ID)).resolves.toEqual({
      ok: false,
      kind: "indisponivel",
    });
    await expect(verificarUsuarioMfa(null, USER_ID)).resolves.toEqual({
      ok: false,
      kind: "indisponivel",
    });
  });

  it("usuário inexistente (404) -> invalido", async () => {
    const admin = adminComThis();
    admin.auth.admin.getUserById = async function (this: unknown) {
      if (this !== admin.auth.admin) throw new TypeError("unbound getUserById");
      return { data: null, error: { status: 404 } } as any;
    };
    await expect(verificarUsuarioMfa(admin, USER_ID)).resolves.toEqual({
      ok: false,
      kind: "invalido",
    });
  });
});
