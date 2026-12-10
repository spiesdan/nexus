import { describe, expect, it, vi } from "vitest";

// O ingest importa audit → supabase/server → env; o mock corta a cadeia.
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import { hashComSegredo } from "@/lib/auth/vinculo-de-telefone";
import { gravarNumeroObservadoDaSessao } from "@/lib/channels/numero-observado";
import { env } from "@/lib/env";
import { dispatchWahaEvent, type WahaEnvelope } from "@/lib/waha/ingest";

/**
 * O ATO 2 DO VÍNCULO NÃO PODE NASCER CONTATO.
 *
 * Dois caminhos chegavam ao CRM antes desta correção:
 *   - `@lid`: o `from` é opaco, então a guarda `kind === "phone"` não
 *     interceptava e o código virava contato + `messages.body`;
 *   - `fromMe` no self-chat: no self-host o número da empresa é o do dono, e
 *     a mensagem com o código entra como "operador respondeu do celular".
 *
 * O teste entra pelo roteador de produção (`dispatchWahaEvent`), que é quem
 * decide o ramo. O banco é um duplo em memória com as tabelas que o caminho
 * interceptado toca; `messages` fica vazio de propósito: nada de CRM pode ser
 * escrito quando o código é reconhecido.
 */

type Row = Record<string, unknown>;

class FakeQuery {
  private filtros: Array<(r: Row) => boolean> = [];
  private operacao: "select" | "insert" | "update" = "select";
  private payload: Row | null = null;

  constructor(
    private readonly db: FakeDb,
    private readonly tabela: string,
  ) {}

  select(): this {
    return this;
  }
  insert(payload: Row): this {
    this.operacao = "insert";
    this.payload = payload;
    return this;
  }
  update(payload: Row): this {
    this.operacao = "update";
    this.payload = payload;
    return this;
  }
  eq(coluna: string, valor: unknown): this {
    this.filtros.push((r) => r[coluna] === valor);
    return this;
  }
  in(coluna: string, valores: unknown[]): this {
    this.filtros.push((r) => valores.includes(r[coluna]));
    return this;
  }
  is(coluna: string, valor: unknown): this {
    this.filtros.push((r) => (r[coluna] ?? null) === valor);
    return this;
  }
  gt(coluna: string, valor: unknown): this {
    this.filtros.push((r) => String(r[coluna]) > String(valor));
    return this;
  }
  order(): this {
    return this;
  }
  limit(): this {
    return this;
  }

  private filtrar(): Row[] {
    return (this.db.tabelas[this.tabela] ?? []).filter((r) => this.filtros.every((f) => f(r)));
  }

  private executar(): { data: unknown; error: { code?: string; message: string } | null } {
    if (this.operacao === "insert") {
      const linha = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...this.payload };
      this.db.tabelas[this.tabela] = [...(this.db.tabelas[this.tabela] ?? []), linha];
      return { data: null, error: null };
    }

    const alvo = this.filtrar();
    if (this.operacao === "update") {
      for (const linha of alvo) Object.assign(linha, this.payload);
      return { data: alvo, error: null };
    }
    return { data: alvo, error: null };
  }

  maybeSingle(): Promise<{ data: unknown; error: unknown }> {
    const { data, error } = this.executar();
    const lista = Array.isArray(data) ? data : data ? [data] : [];
    return Promise.resolve({ data: lista[0] ?? null, error });
  }

  then<T>(
    resolve: (v: { data: unknown; error: unknown }) => T,
    reject?: (e: unknown) => T,
  ): Promise<T> {
    return Promise.resolve(this.executar()).then(resolve, reject);
  }
}

class FakeDb {
  tabelas: Record<string, Row[]> = {};

  client() {
    return {
      from: (tabela: string) => new FakeQuery(this, tabela),
    };
  }
}

const SEGREDO = env.PHONE_LINK_CODE_SECRET;

function desafio(): Row {
  return {
    id: "desafio-1",
    organization_id: "org-1",
    user_id: "user-1",
    session_id: "sessao-auth-1",
    public_id: "AB12",
    code_hash: hashComSegredo("123456", "sal", SEGREDO),
    code_salt: "sal",
    attempts: 0,
    last_attempt_external_id: null,
    status: "pending",
    expires_at: new Date(Date.now() + 5 * 60_000).toISOString(),
    created_at: new Date().toISOString(),
  };
}

function envelope(payload: Record<string, unknown>): WahaEnvelope {
  return { event: "message", payload } as WahaEnvelope;
}

describe("vínculo no ingest", () => {
  it("@lid intercepta antes do CRM e usa o telefone de remoteJidAlt", async () => {
    const db = new FakeDb();
    db.tabelas.user_phone_challenges = [desafio()];

    await dispatchWahaEvent(
      db.client() as never,
      { id: "sessao-canal-1", organization_id: "org-1", phone_number: "+551133334444" } as never,
      envelope({
        id: "true_250302204792918@lid_ABC",
        from: "250302204792918@lid",
        body: "vincular AB12 123456",
        type: "chat",
        timestamp: Math.floor(Date.now() / 1000),
        _data: { key: { remoteJidAlt: "5511987654321@s.whatsapp.net" } },
      }),
      "req-lid",
    );

    expect(db.tabelas.messages ?? []).toHaveLength(0);
    expect(db.tabelas.user_phone_challenges![0]!.status).toBe("consumed");
    expect(db.tabelas.user_phones).toHaveLength(1);
    expect(db.tabelas.user_phones![0]).toMatchObject({
      user_id: "user-1",
      phone_e164: "+5511987654321",
      status: "pending",
      verified_session_id: "sessao-canal-1",
    });
  });

  it("fromMe do self-chat intercepta antes do CRM", async () => {
    const db = new FakeDb();
    db.tabelas.user_phone_challenges = [desafio()];

    await dispatchWahaEvent(
      db.client() as never,
      { id: "sessao-canal-1", organization_id: "org-1", phone_number: "+5511987654321" } as never,
      envelope({
        id: "true_5511987654321@c.us_ABC",
        from: "5511987654321@c.us",
        fromMe: true,
        body: "vincular AB12 123456",
        type: "chat",
        timestamp: Math.floor(Date.now() / 1000),
      }),
      "req-self",
    );

    expect(db.tabelas.messages ?? []).toHaveLength(0);
    expect(db.tabelas.user_phone_challenges![0]!.status).toBe("consumed");
    expect(db.tabelas.user_phones![0]).toMatchObject({
      user_id: "user-1",
      phone_e164: "+5511987654321",
      status: "pending",
    });
  });

  it("sessão recém-criada (phone_number null) grava no onboarding e o self-chat intercepta", async () => {
    const db = new FakeDb();
    db.tabelas.channel_sessions = [
      { id: "sessao-canal-1", organization_id: "org-1", phone_number: null },
    ];
    db.tabelas.user_phone_challenges = [desafio()];

    // É o que o GET do onboarding faz ao ver WORKING depois do QR: sem isto a
    // coluna fica nula e o fromMe do self-chat nunca é reconhecido.
    const telefone = await gravarNumeroObservadoDaSessao({
      client: db.client() as never,
      organizationId: "org-1",
      sessionId: "sessao-canal-1",
      jid: "5511987654321@c.us",
      statusAoVivo: "WORKING",
    });
    expect(telefone).toBe("5511987654321");
    expect(db.tabelas.channel_sessions![0]!.phone_number).toBe("5511987654321");

    await dispatchWahaEvent(
      db.client() as never,
      { id: "sessao-canal-1", organization_id: "org-1", phone_number: telefone } as never,
      envelope({
        id: "true_5511987654321@c.us_FRESH",
        from: "5511987654321@c.us",
        fromMe: true,
        body: "vincular AB12 123456",
        type: "chat",
        timestamp: Math.floor(Date.now() / 1000),
      }),
      "req-fresh",
    );

    expect(db.tabelas.messages ?? []).toHaveLength(0);
    expect(db.tabelas.user_phone_challenges![0]!.status).toBe("consumed");
    expect(db.tabelas.user_phones![0]).toMatchObject({
      user_id: "user-1",
      phone_e164: "+5511987654321",
      status: "pending",
    });
  });

  it("redige o código no webhook_events_log (raw_body e payload_parsed)", async () => {
    const db = new FakeDb();
    db.tabelas.user_phone_challenges = [desafio()];
    db.tabelas.webhook_events_log = [
      {
        id: "log-1",
        organization_id: "org-1",
        provider: "waha",
        external_id: "evt-red",
        raw_body: JSON.stringify({ payload: { body: "vincular AB12 123456" } }),
        payload_parsed: { payload: { body: "vincular AB12 123456" } },
      },
    ];

    await dispatchWahaEvent(
      db.client() as never,
      { id: "sessao-canal-1", organization_id: "org-1", phone_number: "+5531999990000" } as never,
      envelope({
        id: "evt-red",
        from: "5511987654321@c.us",
        body: "vincular AB12 123456",
        type: "chat",
        timestamp: Math.floor(Date.now() / 1000),
      }),
      "req-red",
    );

    const log = db.tabelas.webhook_events_log![0]!;
    expect(log.raw_body).toContain("[código de vínculo]");
    expect(log.raw_body).not.toContain("123456");
    expect(JSON.stringify(log.payload_parsed)).not.toContain("123456");
  });

  it("raw_body nulo não derruba a redação do payload", async () => {
    const db = new FakeDb();
    db.tabelas.user_phone_challenges = [desafio()];
    db.tabelas.webhook_events_log = [
      {
        id: "log-2",
        organization_id: "org-1",
        provider: "waha",
        external_id: "evt-null",
        raw_body: null,
        payload_parsed: { payload: { body: "vincular AB12 123456" } },
      },
    ];

    await dispatchWahaEvent(
      db.client() as never,
      { id: "sessao-canal-1", organization_id: "org-1", phone_number: "+5531999990001" } as never,
      envelope({
        id: "evt-null",
        from: "5511987654321@c.us",
        body: "vincular AB12 123456",
        type: "chat",
        timestamp: Math.floor(Date.now() / 1000),
      }),
      "req-null",
    );

    const log = db.tabelas.webhook_events_log![0]!;
    expect(log.raw_body).toBeNull();
    expect(JSON.stringify(log.payload_parsed)).toContain("[código de vínculo]");
  });
});
