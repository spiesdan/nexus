/**
 * A guarda de configuração dentro de `transmitirCartaRegistrada`.
 *
 * A rota de retransmissão checa a configuração antes de reservar a chave, mas
 * a configuração pode sumir entre a checagem e a transmissão. Sem esta saída,
 * a função gravaria um `carta_correcao_resultado` `registrada_local` — o
 * evento repetido que o #1221 existe para eliminar.
 *
 * A criação da carta NÃO passa a opção: ela registra UM evento dizendo por que
 * a carta ficou local, e isso é história, não clique repetido.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createAdminClient } from "@/lib/supabase/admin";

import {
  carregarContextoSped,
  motivoDeNaoTransmitir,
  montarMensagemCarta,
} from "./eventos";
import { transmitirCartaRegistrada } from "./transmissao";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("./eventos", () => ({
  carregarContextoSped: vi.fn(),
  motivoDeNaoTransmitir: vi.fn(),
  montarMensagemCarta: vi.fn(() => "[1/20] correção"),
  transmitirCartaCorrecao: vi.fn(),
  transmitirInutilizacao: vi.fn(),
}));

const ORG = "22222222-2222-4222-8222-222222222222";
const EVENT = "44444444-4444-4444-8444-444444444444";
const INVOICE = "55555555-5555-4555-8555-555555555555";

const DADOS = {
  chave: "35261234567890123456789012345678901234567890",
  correcao: "Correção de teste",
  sequencia: 1,
};

interface Escrita {
  table: string;
  op: "insert" | "update" | "delete";
  payload: unknown;
}

function fakeAdmin() {
  const escritas: Escrita[] = [];

  function cadeia(op: "select" | Escrita["op"]) {
    const q = {
      select: () => q,
      eq: () => q,
      maybeSingle: async () =>
        op === "select"
          ? { data: { invoice_id: INVOICE }, error: null }
          : { data: null, error: null },
      single: async () =>
        op === "insert"
          ? {
              data: {
                id: "66666666-6666-4666-8666-666666666666",
                tipo: "carta_correcao_resultado",
                status: "registrada_local",
                mensagem: "[1/20] correção",
                protocolo: null,
                created_at: "2026-12-11T00:00:00.000Z",
              },
              error: null,
            }
          : { data: null, error: null },
    };
    return q;
  }

  const client = {
    from: (table: string) => ({
      select: () => cadeia("select"),
      insert: (payload: unknown) => {
        escritas.push({ table, op: "insert", payload });
        return cadeia("insert");
      },
      update: (payload: unknown) => {
        escritas.push({ table, op: "update", payload });
        return cadeia("update");
      },
      delete: () => {
        escritas.push({ table, op: "delete", payload: null });
        return cadeia("delete");
      },
    }),
  };

  vi.mocked(createAdminClient).mockReturnValue(client as never);
  return escritas;
}

describe("transmitirCartaRegistrada — sem configuração não escreve", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("sem contexto e com a opção da retransmissão: devolve semConfig e não insere", async () => {
    const escritas = fakeAdmin();
    vi.mocked(carregarContextoSped).mockResolvedValue(null);

    const r = await transmitirCartaRegistrada(ORG, EVENT, DADOS, { recusarSemConfig: true });

    expect(r).toEqual({
      evento: null,
      motivo: "Sem configuração fiscal para a organização.",
      semConfig: true,
    });
    expect(escritas).toEqual([]);
  });

  it("provedor stub (contexto existe, transmissão bloqueada) também não insere", async () => {
    const escritas = fakeAdmin();
    vi.mocked(carregarContextoSped).mockResolvedValue({} as never);
    vi.mocked(motivoDeNaoTransmitir).mockReturnValue(
      "Provedor fiscal é o stub: nada é transmitido à SEFAZ (configure o sidecar).",
    );

    const r = await transmitirCartaRegistrada(ORG, EVENT, DADOS, { recusarSemConfig: true });

    expect(r.semConfig).toBe(true);
    expect(r.motivo).toContain("stub");
    expect(escritas).toEqual([]);
  });

  it("a criação (sem a opção) continua registrando UM evento com o motivo", async () => {
    const escritas = fakeAdmin();
    vi.mocked(carregarContextoSped).mockResolvedValue(null);
    vi.mocked(montarMensagemCarta).mockReturnValue("[1/20] correção");

    const r = await transmitirCartaRegistrada(ORG, EVENT, DADOS);

    expect(r.semConfig).toBeUndefined();
    expect(r.evento?.status).toBe("registrada_local");
    expect(escritas).toHaveLength(1);
    expect(escritas[0]).toMatchObject({ table: "fiscal_events", op: "insert" });
  });
});
