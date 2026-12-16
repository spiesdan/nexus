/**
 * A ROTA DA LISTA DE CONTATOS — o que a Carteira manda na query string chega
 * ao handler já normalizado (variantes de cidade, status, próxima ação com
 * alias `atrasada` → `vencida` e `sem_cidade=1`), e query inválida é 422 antes
 * de qualquer consulta.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { loadAuthUser, resolveActiveOrg } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";

import { listContactsHandler } from "./_handler";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/auth/server", () => ({ loadAuthUser: vi.fn(), resolveActiveOrg: vi.fn() }));
// A instrumentação de SLO usa `after()` do Next e não é o objeto deste teste.
vi.mock("@/lib/observabilidade/rotas", () => ({
  comMetricas: (_nome: string, handler: unknown) => handler,
}));
vi.mock("./_handler", () => ({
  listContactsHandler: vi.fn(),
  createContactHandler: vi.fn(),
}));

const ORG = "22222222-2222-4222-8222-222222222222";
const USER = "11111111-1111-4111-8111-111111111111";

function req(querystring = ""): NextRequest {
  return new NextRequest(`http://localhost/api/v1/contacts${querystring}`);
}

beforeEach(() => {
  vi.mocked(listContactsHandler).mockReset();
  vi.mocked(listContactsHandler).mockResolvedValue({
    contacts: [] as never,
    cursor: null,
    has_more: false,
  });
  vi.mocked(createClient).mockResolvedValue({
    auth: {
      getUser: async () => ({ data: { user: { id: USER } }, error: null }),
    },
  } as never);
  vi.mocked(loadAuthUser).mockResolvedValue({ id: USER } as never);
  vi.mocked(resolveActiveOrg).mockResolvedValue({ orgId: ORG } as never);
});

describe("GET /api/v1/contacts", () => {
  it("repassa filtros da Carteira já normalizados e devolve envelope {data, meta}", async () => {
    vi.mocked(listContactsHandler).mockResolvedValue({
      contacts: [{ id: "c1", carteira_status: "contatado" }] as never,
      cursor: "proximo",
      has_more: true,
    });

    const { GET } = await import("@/app/api/v1/contacts/route");
    const res = await GET(
      req(
        "?cidade=Irati&cidade=IRATI&uf=PR&carteira_status=contatado&proxima_acao=atrasada&sem_cidade=1",
      ),
    );

    expect(res.status).toBe(200);
    const corpo = (await res.json()) as {
      data: unknown[];
      meta: { cursor: string | null; has_more: boolean };
    };
    expect(corpo.data).toHaveLength(1);
    expect(corpo.meta).toEqual({ cursor: "proximo", has_more: true });

    expect(listContactsHandler).toHaveBeenCalledTimes(1);
    const [client, ctx, query] = vi.mocked(listContactsHandler).mock.calls[0]!;
    expect(client).toBeDefined();
    expect(ctx).toMatchObject({
      organization_id: ORG,
      actor: { type: "user", id: USER },
    });
    expect(query).toMatchObject({
      cidade: ["Irati", "IRATI"],
      uf: "PR",
      carteira_status: "contatado",
      proxima_acao: "vencida",
      sem_cidade: true,
    });
  });

  it("status inválido é 422 e não chama o handler", async () => {
    const { GET } = await import("@/app/api/v1/contacts/route");
    const res = await GET(req("?carteira_status=invalido"));

    expect(res.status).toBe(422);
    const corpo = (await res.json()) as { error: { code: string } };
    expect(corpo.error.code).toBe("validation_failed");
    expect(listContactsHandler).not.toHaveBeenCalled();
  });

  it("sem sessão é 401 e não chama o handler", async () => {
    vi.mocked(createClient).mockResolvedValue({
      auth: {
        getUser: async () => ({ data: { user: null }, error: { message: "no session" } }),
      },
    } as never);

    const { GET } = await import("@/app/api/v1/contacts/route");
    const res = await GET(req());

    expect(res.status).toBe(401);
    expect(listContactsHandler).not.toHaveBeenCalled();
  });
});
