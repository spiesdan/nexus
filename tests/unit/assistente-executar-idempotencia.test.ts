/**
 * B-5 — `Idempotency-Key` obrigatória no assistente/executar.
 *
 * O que este teste trava:
 *  - mesma chave + mesmo corpo executa UMA vez e o retry é replay
 *    (`Idempotent-Replayed: true`, requestId novo, executor não chamado);
 *  - mesma chave + outro payload = 409 `idempotency_conflict`;
 *  - duas requisições concorrentes com a mesma chave: uma executa, a outra 409;
 *  - sem header/chave inválida = 422 sem reserva e sem efeito; ação
 *    desconhecida continua 422 antes da auth;
 *  - papel abaixo do piso = 403 antes de qualquer replay (rebaixado não
 *    reaproveita sucesso antigo);
 *  - dois usuários/duas orgs com a mesma chave não colidem;
 *  - 4xx antes do efeito aborta a chave (retry executa); 5xx grava a resposta
 *    500 e o retry não reexecuta;
 *  - erro do helper de idempotência falha fechado (500) sem efeito.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireRole: vi.fn(),
  createClient: vi.fn(),
  createAdminClient: vi.fn(),
  executarProposta: vi.fn(),
  reservarIdempotencia: vi.fn(),
}));

vi.mock("@/lib/auth/require-role", () => ({ requireRole: mocks.requireRole }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.createAdminClient }));
vi.mock("@/lib/assistente/propostas", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/assistente/propostas")>();
  return { ...real, executarProposta: mocks.executarProposta };
});
vi.mock("@/lib/api/idempotencia", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/api/idempotencia")>();
  return { ...real, reservarIdempotencia: mocks.reservarIdempotencia };
});

import { ApiError } from "@/lib/api/types";
import { hashDaRequisicao } from "@/lib/api/idempotencia";
import { POST } from "@/app/api/v1/assistente/executar/route";
import { ACOES_DO_ASSISTENTE } from "@/lib/assistente/propostas";

const USER_1 = "user-1";
const USER_2 = "user-2";
const ORG_1 = "org-1";
const ORG_2 = "org-2";
const CHAVE = "pedido-0001-abc";
const PAYLOAD = { cliente_id: "11111111-1111-4111-8111-111111111111" };
const RESULTADO = {
  mensagem: "Pedido criado PED-0001.",
  link: { rotulo: "Abrir pedido", href: "/app/pedidos/1" },
};

type RespostaGravada = { status: number; body: unknown };
type Registro = {
  requestHash: string;
  emAndamento: boolean;
  resposta?: RespostaGravada;
};

let store: Map<string, Registro>;

function authOk(overrides: { userId?: string; orgId?: string; role?: string } = {}) {
  return {
    ok: true as const,
    user: { id: overrides.userId ?? USER_1 },
    org: { orgId: overrides.orgId ?? ORG_1, role: overrides.role ?? "agent", name: "Org" },
  };
}

function pedido(
  corpo: unknown = { acao: "criar_pedido", payload: PAYLOAD },
  chave?: string,
): NextRequest {
  return new NextRequest("http://localhost/api/v1/assistente/executar", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(chave !== undefined ? { "Idempotency-Key": chave } : {}),
    },
    body: JSON.stringify(corpo),
  });
}

async function json(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}

beforeEach(() => {
  vi.clearAllMocks();
  store = new Map();
  mocks.requireRole.mockResolvedValue(authOk() as never);
  mocks.createClient.mockResolvedValue({} as never);
  mocks.createAdminClient.mockReturnValue({} as never);
  mocks.executarProposta.mockResolvedValue(RESULTADO as never);
  mocks.reservarIdempotencia.mockImplementation(
    async (
      _admin: unknown,
      args: { orgId: string; endpoint: string; chave: string; requestHash: string },
    ) => {
      const k = `${args.orgId}|${args.endpoint}|${args.chave}`;
      const existente = store.get(k);
      if (existente) {
        if (existente.requestHash !== args.requestHash) return { estado: "conflito" };
        if (existente.emAndamento) return { estado: "em_andamento" };
        return { estado: "replay", resposta: existente.resposta };
      }
      const registro: Registro = { requestHash: args.requestHash, emAndamento: true };
      store.set(k, registro);
      return {
        estado: "livre",
        finalizar: async (resposta: RespostaGravada) => {
          registro.emAndamento = false;
          registro.resposta = resposta;
        },
        abortar: async () => {
          store.delete(k);
        },
      };
    },
  );
});

describe("B-5 — Idempotency-Key obrigatória", () => {
  it("sem header é 422 sem reservar chave nem executar", async () => {
    const res = await POST(pedido());
    expect(res.status).toBe(422);
    expect((await json(res)).error).toMatchObject({ code: "validation_failed" });
    expect(mocks.reservarIdempotencia).not.toHaveBeenCalled();
    expect(mocks.executarProposta).not.toHaveBeenCalled();
  });

  it.each([
    ["curta", "a".repeat(7)],
    ["longa demais", "a".repeat(129)],
    ["espaço", "chave com espaco"],
    ["barra", "chave/barra"],
    ["query", "chave?x=1"],
    ["vazia só com espaços", "        "],
    ["símbolo fora do alfabeto", "chave@segura!"],
  ])("chave inválida (%s) é 422 sem reservar nem executar", async (_rotulo, chave) => {
    const res = await POST(pedido(undefined, chave));
    expect(res.status).toBe(422);
    expect((await json(res)).error).toMatchObject({ code: "validation_failed" });
    expect(mocks.reservarIdempotencia).not.toHaveBeenCalled();
    expect(mocks.executarProposta).not.toHaveBeenCalled();
  });

  it("ação desconhecida continua 422 antes da auth (mesmo sem chave)", async () => {
    const res = await POST(pedido({ acao: "apagar_banco", payload: {} }));
    expect(res.status).toBe(422);
    expect(await json(res)).toMatchObject({
      error: { code: "validation_failed", message: "Ação desconhecida." },
    });
    expect(mocks.requireRole).not.toHaveBeenCalled();
    expect(mocks.reservarIdempotencia).not.toHaveBeenCalled();
  });

  it("sem auth válida responde o erro do requireRole antes de validar a chave", async () => {
    mocks.requireRole.mockResolvedValue({
      ok: false,
      response: new Response(JSON.stringify({ error: { code: "unauthenticated" } }), {
        status: 401,
      }),
    } as never);
    const res = await POST(pedido());
    expect(res.status).toBe(401);
    expect(mocks.reservarIdempotencia).not.toHaveBeenCalled();
    expect(mocks.executarProposta).not.toHaveBeenCalled();
  });
});

describe("B-5 — uma execução por chave e replay seguro (6 ações)", () => {
  it.each(Object.keys(ACOES_DO_ASSISTENTE))(
    "%s: primeira executa 201; retry com mesma chave/corpo é replay 201 sem reexecutar",
    async (acao) => {
      const corpo = { acao, payload: PAYLOAD };
      const primeira = await POST(pedido(corpo, CHAVE));
      expect(primeira.status).toBe(201);
      expect(primeira.headers.get("Idempotent-Replayed")).not.toBe("true");
      const corpoPrimeira = await json(primeira);
      expect(corpoPrimeira).toEqual({ data: RESULTADO });
      const requestIdPrimeiro = primeira.headers.get("X-Request-Id");
      expect(requestIdPrimeiro).toBeTruthy();
      expect(mocks.executarProposta).toHaveBeenCalledTimes(1);

      mocks.executarProposta.mockClear();
      const segunda = await POST(pedido(corpo, CHAVE));
      expect(segunda.status).toBe(201);
      expect(segunda.headers.get("Idempotent-Replayed")).toBe("true");
      expect(segunda.headers.get("X-Request-Id")).not.toBe(requestIdPrimeiro);
      expect(await json(segunda)).toEqual(corpoPrimeira);
      expect(mocks.executarProposta).not.toHaveBeenCalled();
    },
  );

  it("mesma chave + payload diferente é 409 idempotency_conflict sem novo efeito", async () => {
    const primeira = await POST(pedido({ acao: "criar_pedido", payload: PAYLOAD }, CHAVE));
    expect(primeira.status).toBe(201);

    const segunda = await POST(
      pedido({ acao: "criar_pedido", payload: { ...PAYLOAD, observacao: "outro" } }, CHAVE),
    );
    expect(segunda.status).toBe(409);
    expect((await json(segunda)).error).toMatchObject({ code: "idempotency_conflict" });
    expect(mocks.executarProposta).toHaveBeenCalledTimes(1);
  });

  it("concorrência: com a mesma chave, uma executa e a outra recebe 409 sem duplicar", async () => {
    let liberar!: (v: typeof RESULTADO) => void;
    const pendente = new Promise<typeof RESULTADO>((resolve) => {
      liberar = resolve;
    });
    mocks.executarProposta.mockReturnValueOnce(pendente);

    const p1 = POST(pedido(undefined, CHAVE));
    // deixa a primeira reivindicar a chave e ficar aguardando o executor
    await new Promise((r) => setTimeout(r, 0));
    const segunda = await POST(pedido(undefined, CHAVE));
    expect(segunda.status).toBe(409);
    expect((await json(segunda)).error).toMatchObject({ code: "conflict" });

    liberar(RESULTADO);
    const primeira = await p1;
    expect(primeira.status).toBe(201);
    expect(mocks.executarProposta).toHaveBeenCalledTimes(1);
  });

  it("dois usuários da mesma org com a mesma chave não colidem (namespace por userId)", async () => {
    const r1 = await POST(pedido(undefined, CHAVE));
    expect(r1.status).toBe(201);

    mocks.requireRole.mockResolvedValue(authOk({ userId: USER_2 }) as never);
    const r2 = await POST(pedido(undefined, CHAVE));
    expect(r2.status).toBe(201);
    expect(r2.headers.get("Idempotent-Replayed")).not.toBe("true");
    expect(mocks.executarProposta).toHaveBeenCalledTimes(2);

    const reservas = mocks.reservarIdempotencia.mock.calls;
    expect(reservas[0]![1]).toMatchObject({ endpoint: `assistente.executar:${USER_1}` });
    expect(reservas[1]![1]).toMatchObject({ endpoint: `assistente.executar:${USER_2}` });
  });

  it("outra organização com a mesma chave não colide", async () => {
    const r1 = await POST(pedido(undefined, CHAVE));
    expect(r1.status).toBe(201);

    mocks.requireRole.mockResolvedValue(authOk({ orgId: ORG_2 }) as never);
    const r2 = await POST(pedido(undefined, CHAVE));
    expect(r2.status).toBe(201);
    expect(r2.headers.get("Idempotent-Replayed")).not.toBe("true");
    expect(mocks.executarProposta).toHaveBeenCalledTimes(2);
  });

  it("papel abaixo do piso é 403 antes de replay de sucesso antigo", async () => {
    const primeira = await POST(pedido(undefined, CHAVE));
    expect(primeira.status).toBe(201);

    mocks.requireRole.mockResolvedValue({
      ok: false,
      response: new Response(JSON.stringify({ error: { code: "forbidden" } }), { status: 403 }),
    } as never);
    const rebaixado = await POST(pedido(undefined, CHAVE));
    expect(rebaixado.status).toBe(403);
    expect(mocks.executarProposta).toHaveBeenCalledTimes(1);
  });

  it("chave é reservada com hash de {userId, acao, payload} e trim", async () => {
    const res = await POST(pedido(undefined, `  ${CHAVE}  `));
    expect(res.status).toBe(201);
    expect(mocks.reservarIdempotencia).toHaveBeenCalledWith(
      expect.anything(),
      {
        orgId: ORG_1,
        endpoint: `assistente.executar:${USER_1}`,
        chave: CHAVE,
        requestHash: hashDaRequisicao({ userId: USER_1, acao: "criar_pedido", payload: PAYLOAD }),
      },
    );
  });
});

describe("B-5 — falhas", () => {
  it("4xx antes do efeito aborta a chave e o retry com a mesma chave executa", async () => {
    mocks.executarProposta.mockRejectedValueOnce(
      new ApiError(422, "validation_failed", undefined, "req", "A proposta mudou no caminho."),
    );
    const primeira = await POST(pedido(undefined, CHAVE));
    expect(primeira.status).toBe(422);
    expect((await json(primeira)).error).toMatchObject({ code: "validation_failed" });
    expect(store.size).toBe(0);

    const retry = await POST(pedido(undefined, CHAVE));
    expect(retry.status).toBe(201);
    expect(retry.headers.get("Idempotent-Replayed")).not.toBe("true");
    expect(mocks.executarProposta).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["erro inesperado", new Error("falha inesperada")],
    ["ApiError 500", new ApiError(500, "internal_error", undefined, "req", "Erro interno.")],
  ])("5xx depois de iniciar (%s) grava a resposta 500 e o retry não reexecuta", async (_r, erro) => {
    mocks.executarProposta.mockRejectedValueOnce(erro);
    const primeira = await POST(pedido(undefined, CHAVE));
    expect(primeira.status).toBe(500);
    const corpoPrimeira = await json(primeira);
    expect(corpoPrimeira.error).toMatchObject({ code: "internal_error" });
    expect(mocks.executarProposta).toHaveBeenCalledTimes(1);

    const retry = await POST(pedido(undefined, CHAVE));
    expect(retry.status).toBe(500);
    expect(retry.headers.get("Idempotent-Replayed")).toBe("true");
    expect(await json(retry)).toEqual(corpoPrimeira);
    expect(mocks.executarProposta).toHaveBeenCalledTimes(1);
  });

  it("erro do helper (estado erro) é 500 fail-closed sem executar", async () => {
    mocks.reservarIdempotencia.mockResolvedValueOnce({ estado: "erro", erro: "boom" });
    const res = await POST(pedido(undefined, CHAVE));
    expect(res.status).toBe(500);
    expect((await json(res)).error).toMatchObject({ code: "internal_error" });
    expect(mocks.executarProposta).not.toHaveBeenCalled();
  });

  it("exceção do helper é 500 fail-closed sem executar", async () => {
    mocks.reservarIdempotencia.mockRejectedValueOnce(new Error("conexão"));
    const res = await POST(pedido(undefined, CHAVE));
    expect(res.status).toBe(500);
    expect((await json(res)).error).toMatchObject({ code: "internal_error" });
    expect(mocks.executarProposta).not.toHaveBeenCalled();
  });
});
