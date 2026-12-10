import { describe, expect, it } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";

import { env } from "@/lib/env";

import {
  emitirCodigoDeVinculo,
  ErroDeRedacaoDoWebhook,
  hashComSegredo,
  intencaoDeVinculo,
  interceptarVinculoDeTelefone,
  redigirCodigoNoWebhookLog,
  telefoneMascarado,
} from "./vinculo-de-telefone";

/**
 * O fake cobre só as formas que o módulo usa: select/insert/update com eq/in/gt
 * e `maybeSingle`. É um banco em memória, não um mock de chamadas — o teste
 * mede o EFEITO (linha criada, tentativa contada, código consumido), que é o
 * que o ingest depende.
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
  gt(coluna: string, valor: unknown): this {
    this.filtros.push((r) => String(r[coluna]) > String(valor));
    return this;
  }
  is(coluna: string, valor: unknown): this {
    this.filtros.push((r) => (r[coluna] ?? null) === valor);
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
      this.db.ultimoUpdate = { tabela: this.tabela, linhas: alvo, payload: this.payload };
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
  ultimoUpdate: { tabela: string; linhas: Row[]; payload: Row | null } | null = null;

  client(): SupabaseClient {
    return {
      from: (tabela: string) => new FakeQuery(this, tabela),
    } as unknown as SupabaseClient;
  }
}

// O módulo lê o segredo de `lib/env.ts`; o setup de teste injeta o placeholder.
const SEGREDO = env.PHONE_LINK_CODE_SECRET;

describe("intenção de vínculo", () => {
  it("só a mensagem explícita com discriminador casa", () => {
    expect(intencaoDeVinculo("vincular AB12 123456")).toEqual({
      codigo: "123456",
      prefixo: "AB12",
      explicita: true,
    });
    expect(intencaoDeVinculo("VINCULAR TELEFONE ab12 654321")).toEqual({
      codigo: "654321",
      prefixo: "AB12",
      explicita: true,
    });
  });

  it("verbo sem discriminador NÃO é intenção de vínculo", () => {
    expect(intencaoDeVinculo("vincular 123456")).toBeNull();
  });

  it("discriminador com letra ambígua (I/L/O/U) não casa", () => {
    expect(intencaoDeVinculo("vincular IL0U 123456")).toBeNull();
  });

  it("aceita o código solto só para marcá-lo como NÃO explícito", () => {
    expect(intencaoDeVinculo(" 123456 ")).toEqual({ codigo: "123456", prefixo: null, explicita: false });
  });

  it("ignora valor de 5 dígitos, texto e vazio", () => {
    expect(intencaoDeVinculo("15000")).toBeNull();
    expect(intencaoDeVinculo("vincular amanhã")).toBeNull();
    expect(intencaoDeVinculo(null)).toBeNull();
  });
});

describe("material do código", () => {
  it("o hash muda com o salt e não contém o código", () => {
    const a = hashComSegredo("123456", "salt-a", SEGREDO);
    const b = hashComSegredo("123456", "salt-b", SEGREDO);
    expect(a).not.toBe(b);
    expect(a).not.toContain("123456");
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it("mascara o telefone sem esconder DDI/DDD nem os quatro últimos", () => {
    expect(telefoneMascarado("+5511987654321")).toBe("+5511*****4321");
    expect(telefoneMascarado("+5547996751010")).toBe("+5547*****1010");
  });
});

function desafio(over: Row = {}): Row {
  return {
    id: crypto.randomUUID(),
    organization_id: "org-1",
    user_id: "user-1",
    session_id: "sessao-1",
    public_id: "AB12",
    code_hash: hashComSegredo("123456", "sal", SEGREDO),
    code_salt: "sal",
    attempts: 0,
    status: "pending",
    expires_at: new Date(Date.now() + 5 * 60_000).toISOString(),
    created_at: new Date().toISOString(),
    ...over,
  };
}

describe("redação do webhook", () => {
  it("falha de update vira erro explícito, não sucesso silencioso", async () => {
    const admin = {
      from: (tabela: string) =>
        tabela === "webhook_events_log"
          ? {
              select: () => ({
                eq: () => ({
                  eq: () => ({
                    eq: () => ({
                      order: () => ({
                        limit: () =>
                          Promise.resolve({
                            data: [{ id: "log-1", raw_body: "vincular AB12 123456", payload_parsed: null }],
                            error: null,
                          }),
                      }),
                    }),
                  }),
                }),
              }),
              update: () => ({
                eq: () => ({
                  eq: () => Promise.resolve({ error: { message: "boom" } }),
                }),
              }),
            }
          : {},
    } as unknown as SupabaseClient;

    await expect(
      redigirCodigoNoWebhookLog({
        admin,
        organizationId: "org-1",
        externalId: "evt-1",
        provider: "canal",
        codigo: "123456",
      }),
    ).rejects.toBeInstanceOf(ErroDeRedacaoDoWebhook);
  });
});

describe("emissão", () => {
  it("invalida o pending anterior e grava só o hash", async () => {
    const db = new FakeDb();
    db.tabelas.user_phone_challenges = [desafio({ id: "antigo" })];

    const { codigo, publicId, expiraEm } = await emitirCodigoDeVinculo({
      admin: db.client(),
      organizationId: "org-1",
      userId: "user-1",
      sessionId: "sessao-1",
    });

    expect(codigo).toMatch(/^\d{6}$/);
    expect(publicId).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(new Date(expiraEm).getTime()).toBeGreaterThan(Date.now());
    const linhas = db.tabelas.user_phone_challenges!;
    expect(linhas.find((l) => l.id === "antigo")?.status).toBe("expired");
    const nova = linhas.find((l) => l.status === "pending")!;
    expect(nova.public_id).toBe(publicId);
    expect(nova.code_hash).not.toBe(codigo);
    expect(nova.code_salt).toBeTruthy();
  });
});

describe("recebimento no ingest", () => {
  it("código certo cria vínculo PENDING e consome a proposta", async () => {
    const db = new FakeDb();
    db.tabelas.user_phone_challenges = [desafio()];

    const resultado = await interceptarVinculoDeTelefone({
      admin: db.client(),
      organizationId: "org-1",
      channelSessionId: "canal-1",
      telefone: "+5511987654321",
      texto: "vincular AB12 123456",
      externalId: "evt-1",
      origem: "inbound",
      provider: "canal",
    });

    expect(resultado).toMatchObject({ interceptado: true, resultado: "vinculo_pendente" });
    expect(db.tabelas.user_phone_challenges![0]!.status).toBe("consumed");

    const vinculo = db.tabelas.user_phones![0]!;
    expect(vinculo).toMatchObject({
      organization_id: "org-1",
      user_id: "user-1",
      phone_e164: "+5511987654321",
      status: "pending",
      proof_method: "whatsapp_code",
      verified_session_id: "canal-1",
    });
    // A posse do número só é provada no ato 3, nunca no recebimento.
    expect(vinculo.approved_at).toBeUndefined();
    expect(vinculo.verified_at).toBeUndefined();
  });

  it("código certo SEM verbo não confirma e segue como mensagem", async () => {
    const db = new FakeDb();
    db.tabelas.user_phone_challenges = [desafio()];

    const resultado = await interceptarVinculoDeTelefone({
      admin: db.client(),
      organizationId: "org-1",
      channelSessionId: "canal-1",
      telefone: "+5511987654321",
      texto: "123456",
      externalId: "evt-solto",
      origem: "inbound",
      provider: "canal",
    });

    expect(resultado).toEqual({ interceptado: false });
    expect(db.tabelas.user_phone_challenges![0]!.status).toBe("pending");
    expect(db.tabelas.user_phone_challenges![0]!.attempts).toBe(0);
    expect(db.tabelas.user_phones ?? []).toHaveLength(0);
  });

  it("prefixo inexistente não debita proposta nenhuma", async () => {
    const db = new FakeDb();
    db.tabelas.user_phone_challenges = [desafio()];

    const resultado = await interceptarVinculoDeTelefone({
      admin: db.client(),
      organizationId: "org-1",
      channelSessionId: "canal-1",
      telefone: "+5511987654321",
      texto: "vincular ZZZZ 123456",
      externalId: "evt-prefixo",
      origem: "inbound",
      provider: "canal",
    });

    expect(resultado).toMatchObject({ interceptado: true, resultado: "codigo_errado" });
    expect(db.tabelas.user_phone_challenges![0]!.attempts).toBe(0);
  });

  it("proposta vencida vira 'expired' e recusa com o motivo certo", async () => {
    const db = new FakeDb();
    db.tabelas.user_phone_challenges = [
      desafio({ expires_at: new Date(Date.now() - 60_000).toISOString() }),
    ];

    const resultado = await interceptarVinculoDeTelefone({
      admin: db.client(),
      organizationId: "org-1",
      channelSessionId: "canal-1",
      telefone: "+5511987654321",
      texto: "vincular AB12 123456",
      externalId: "evt-vencido",
      origem: "inbound",
      provider: "canal",
    });

    expect(resultado).toEqual({ interceptado: true, resultado: "codigo_expirado" });
    expect(db.tabelas.user_phone_challenges![0]!.status).toBe("expired");
    expect(db.tabelas.user_phones ?? []).toHaveLength(0);
  });

  it("reentrega do mesmo código não cria segundo vínculo", async () => {
    const db = new FakeDb();
    db.tabelas.user_phone_challenges = [desafio({ status: "consumed", consumed_at: new Date().toISOString() })];

    const resultado = await interceptarVinculoDeTelefone({
      admin: db.client(),
      organizationId: "org-1",
      channelSessionId: "canal-1",
      telefone: "+5511987654321",
      texto: "vincular AB12 123456",
      externalId: "evt-1",
      origem: "inbound",
      provider: "canal",
    });

    expect(resultado).toEqual({ interceptado: true, resultado: "ja_consumido" });
    expect(db.tabelas.user_phones ?? []).toHaveLength(0);
  });

  it("número já pendente/ativo de outra pessoa é recusado genericamente", async () => {
    const db = new FakeDb();
    db.tabelas.user_phone_challenges = [desafio()];
    db.tabelas.user_phones = [
      { id: "v-1", organization_id: "org-1", user_id: "outra-pessoa", phone_e164: "+5511987654321", status: "active" },
    ];

    const resultado = await interceptarVinculoDeTelefone({
      admin: db.client(),
      organizationId: "org-1",
      channelSessionId: "canal-1",
      telefone: "+5511987654321",
      texto: "vincular AB12 123456",
      externalId: "evt-1",
      origem: "inbound",
      provider: "canal",
    });

    expect(resultado).toEqual({ interceptado: true, resultado: "numero_em_uso" });
    expect(db.tabelas.user_phones).toHaveLength(1);
  });

  it("a terceira tentativa errada mata a proposta", async () => {
    const db = new FakeDb();
    db.tabelas.user_phone_challenges = [desafio({ attempts: 2 })];

    const resultado = await interceptarVinculoDeTelefone({
      admin: db.client(),
      organizationId: "org-1",
      channelSessionId: "canal-1",
      telefone: "+5511999990000",
      texto: "vincular AB12 000000",
      externalId: "evt-3",
      origem: "inbound",
      provider: "canal",
    });

    expect(resultado).toMatchObject({
      interceptado: true,
      resultado: "proposta_morta",
      tentativas_restantes: 0,
    });
    expect(db.tabelas.user_phone_challenges![0]!.status).toBe("dead");
  });

  it("número solto que não casa NÃO é interceptado e segue como mensagem", async () => {
    const db = new FakeDb();
    db.tabelas.user_phone_challenges = [desafio()];

    const resultado = await interceptarVinculoDeTelefone({
      admin: db.client(),
      organizationId: "org-1",
      channelSessionId: "canal-1",
      telefone: "+5511977776666",
      texto: "150000",
      externalId: "evt-preco",
      origem: "inbound",
      provider: "canal",
    });

    expect(resultado).toEqual({ interceptado: false });
    expect(db.tabelas.user_phone_challenges![0]!.attempts).toBe(0);
    expect(db.tabelas.user_phones ?? []).toHaveLength(0);
  });

  it("a reentrega da mesma tentativa errada não gasta duas tentativas", async () => {
    const db = new FakeDb();
    db.tabelas.user_phone_challenges = [desafio({ attempts: 1, last_attempt_external_id: "evt-x" })];

    const resultado = await interceptarVinculoDeTelefone({
      admin: db.client(),
      organizationId: "org-1",
      channelSessionId: "canal-1",
      telefone: "+5511966665555",
      texto: "vincular AB12 000000",
      externalId: "evt-x",
      origem: "inbound",
      provider: "canal",
    });

    expect(resultado).toMatchObject({ interceptado: true, resultado: "codigo_errado" });
    expect(db.tabelas.user_phone_challenges![0]!.attempts).toBe(1);
  });
});
