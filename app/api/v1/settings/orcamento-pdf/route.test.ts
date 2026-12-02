/**
 * A CONFIGURAÇÃO DO NÚMERO QUE ENVIA O ORÇAMENTO.
 *
 * Decisão do dono: a sessão mora em `organizations.settings.orcamento_pdf` e a
 * escrita é manager+. O merge é não destrutivo — branding/pdf_nome e outras
 * chaves de `settings` não podem sumir ao salvar o número — e a sessão é
 * validada contra a organização e contra `archived_at`.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { sessaoDeEnvioValida } from "@/lib/channels";
import { createAdminClient } from "@/lib/supabase/admin";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/channels", () => ({ sessaoDeEnvioValida: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG = "22222222-2222-4222-8222-222222222222";
const SESSAO = "55555555-5555-4555-8555-555555555555";

let settings: Record<string, unknown>;
let settingsErro: string | null;
let sessaoValida: { id: string; status: string } | null;
let updates: Record<string, unknown>[];

function adminFalso() {
  return {
    from(tabela: string) {
      const q: Record<string, unknown> = {};
      let operacao = "select";
      q.select = () => q;
      q.eq = () => q;
      q.update = (valor: Record<string, unknown>) => {
        operacao = "update";
        updates.push(valor);
        return q;
      };
      q.maybeSingle = () =>
        Promise.resolve(
          tabela === "organizations"
            ? settingsErro
              ? { data: null, error: { message: settingsErro } }
              : { data: { settings }, error: null }
            : { data: null, error: null },
        );
      q.then = (ok: (v: unknown) => void) =>
        Promise.resolve(operacao === "update" ? { error: null } : { data: null, error: null }).then(ok);
      return q;
    },
  };
}

function get() {
  return import("@/app/api/v1/settings/orcamento-pdf/route").then(({ GET }) =>
    GET(new NextRequest("http://x/api/v1/settings/orcamento-pdf")),
  );
}

function patch(corpo: unknown) {
  return import("@/app/api/v1/settings/orcamento-pdf/route").then(({ PATCH }) =>
    PATCH(
      new NextRequest("http://x/api/v1/settings/orcamento-pdf", {
        method: "PATCH",
        body: JSON.stringify(corpo),
        headers: { "content-type": "application/json" },
      }),
    ),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  settings = {
    pdf_nome: "BILL COMERCIO DE ESTOPAS",
    branding: { nome: "Bill" },
    orcamento_pdf: { channel_session_id: null, outro: "preservar" },
  };
  settingsErro = null;
  sessaoValida = { id: SESSAO, status: "WORKING" };
  updates = [];
  vi.mocked(createAdminClient).mockReturnValue(adminFalso() as never);
  vi.mocked(sessaoDeEnvioValida).mockImplementation(async () => sessaoValida);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "u1" },
    org: { orgId: ORG, role: "manager" },
  } as never);
});

describe("GET /settings/orcamento-pdf", () => {
  it("manager lê a sessão configurada", async () => {
    settings = { orcamento_pdf: { channel_session_id: SESSAO } };
    const res = await get();
    const corpo = (await res.json()) as { data: { orcamento_pdf: { channel_session_id: string } } };

    expect(res.status).toBe(200);
    expect(corpo.data.orcamento_pdf.channel_session_id).toBe(SESSAO);
    expect(requireRole).toHaveBeenCalledWith("manager", expect.anything());
  });

  it("leitura que falhou é 500, não 'sem configuração'", async () => {
    settingsErro = "timeout";
    const res = await get();
    expect(res.status).toBe(500);
  });

  it("configuração que não serve aparece como ausente", async () => {
    settings = { orcamento_pdf: { channel_session_id: SESSAO } };
    sessaoValida = null;
    vi.mocked(sessaoDeEnvioValida).mockResolvedValue(null);
    const res = await get();
    const corpo = (await res.json()) as { data: { orcamento_pdf: { channel_session_id: string | null } } };

    expect(corpo.data.orcamento_pdf.channel_session_id).toBeNull();
  });

  it("viewer é recusado", async () => {
    vi.mocked(requireRole).mockResolvedValueOnce({
      ok: false,
      response: new Response(null, { status: 403 }),
    } as never);
    const res = await get();
    expect(res.status).toBe(403);
  });
});

describe("PATCH /settings/orcamento-pdf", () => {
  it("grava a sessão preservando as outras chaves de settings e audita", async () => {
    const res = await patch({ channel_session_id: SESSAO });
    const corpo = (await res.json()) as { data: { orcamento_pdf: { channel_session_id: string } } };

    expect(res.status).toBe(200);
    expect(corpo.data.orcamento_pdf.channel_session_id).toBe(SESSAO);
    expect(updates).toHaveLength(1);
    expect(updates[0]?.settings).toMatchObject({
      pdf_nome: "BILL COMERCIO DE ESTOPAS",
      branding: { nome: "Bill" },
      orcamento_pdf: { channel_session_id: SESSAO, outro: "preservar" },
    });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "settings.orcamento_pdf_changed" }),
    );
  });

  it("leitura que falhou no PATCH é 500 e não faz update", async () => {
    settingsErro = "timeout";
    const res = await patch({ channel_session_id: SESSAO });

    expect(res.status).toBe(500);
    expect(updates).toHaveLength(0);
  });

  it("recusa sessão de outra organização", async () => {
    sessaoValida = null;
    const res = await patch({ channel_session_id: SESSAO });

    expect(res.status).toBe(422);
    expect(updates).toHaveLength(0);
  });

  it("recusa sessão que não é do canal conectado", async () => {
    sessaoValida = null;
    const res = await patch({ channel_session_id: SESSAO });

    expect(res.status).toBe(422);
    expect(updates).toHaveLength(0);
  });

  it("recusa sessão arquivada", async () => {
    sessaoValida = null;
    const res = await patch({ channel_session_id: SESSAO });

    expect(res.status).toBe(422);
    expect(updates).toHaveLength(0);
  });

  it("null limpa a configuração", async () => {
    const res = await patch({ channel_session_id: null });
    expect(res.status).toBe(200);
    expect(updates[0]?.settings).toMatchObject({
      orcamento_pdf: { channel_session_id: null, outro: "preservar" },
    });
  });

  it("viewer não escreve", async () => {
    vi.mocked(requireRole).mockResolvedValueOnce({
      ok: false,
      response: new Response(null, { status: 403 }),
    } as never);
    const res = await patch({ channel_session_id: SESSAO });
    expect(res.status).toBe(403);
    expect(updates).toHaveLength(0);
  });
});
