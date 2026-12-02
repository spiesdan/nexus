/**
 * A validação da sessão de envio mora no seam — e só usa colunas seguras.
 */
import { describe, expect, it, vi } from "vitest";

import { sessaoDeEnvioValida } from "./sessao-de-envio";

const ORG = "22222222-2222-4222-8222-222222222222";
const SESSAO = "55555555-5555-4555-8555-555555555555";

function cliente(linha: Record<string, unknown> | null) {
  const selects: string[] = [];
  const q: Record<string, unknown> = {};
  q.select = (colunas: string) => {
    selects.push(colunas);
    return q;
  };
  q.eq = () => q;
  q.maybeSingle = () => Promise.resolve({ data: linha, error: null });
  return { cliente: { from: () => q } as never, selects };
}

const BASE = {
  id: SESSAO,
  organization_id: ORG,
  status: "WORKING",
  provider: "waha",
  waha_session_name: "bill",
  archived_at: null,
};

describe("sessaoDeEnvioValida", () => {
  it("aceita sessão WAHA da organização, não arquivada", async () => {
    const { cliente: supabase } = cliente(BASE);
    await expect(sessaoDeEnvioValida(supabase, ORG, SESSAO)).resolves.toEqual({
      id: SESSAO,
      status: "WORKING",
    });
  });

  it("seleciona só colunas seguras — nada de segredo nem `*`", async () => {
    const { cliente: supabase, selects } = cliente(BASE);
    await sessaoDeEnvioValida(supabase, ORG, SESSAO);
    expect(selects[0]).not.toContain("*");
    expect(selects[0]).not.toContain("webhook_secret");
    expect(selects[0]).not.toContain("webhook_path_token");
    expect(selects[0]).toContain("waha_session_name");
    expect(selects[0]).toContain("archived_at");
  });

  it("recusa sessão que sumiu", async () => {
    const { cliente: supabase } = cliente(null);
    await expect(sessaoDeEnvioValida(supabase, ORG, SESSAO)).resolves.toBeNull();
  });

  it("recusa sessão arquivada", async () => {
    const { cliente: supabase } = cliente({ ...BASE, archived_at: "2026-12-01T00:00:00Z" });
    await expect(sessaoDeEnvioValida(supabase, ORG, SESSAO)).resolves.toBeNull();
  });

  it("recusa provider que não é o canal por QR", async () => {
    const { cliente: supabase } = cliente({
      ...BASE,
      provider: "meta_cloud",
      waha_session_name: null,
    });
    await expect(sessaoDeEnvioValida(supabase, ORG, SESSAO)).resolves.toBeNull();
  });

  it("recusa sessão sem nome de sessão", async () => {
    const { cliente: supabase } = cliente({ ...BASE, waha_session_name: null });
    await expect(sessaoDeEnvioValida(supabase, ORG, SESSAO)).resolves.toBeNull();
  });
});
